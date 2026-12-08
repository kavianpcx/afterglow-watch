package main

import (
	"context"
	"crypto/rand"
	"embed"
	"encoding/base32"
	"encoding/base64"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"math"
	"mime"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"os/signal"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	"unicode"
	"unicode/utf8"
)

//go:embed web/*
var assets embed.FS

const (
	sessionCookie = "afterglow_session"
	roomIdle      = 2 * time.Hour
	roomLimit     = 8
	memberLimit   = 16
	messageLimit  = 80
	mediaLimit    = roomLimit + 2
	maxPosition   = 48 * 60 * 60
)

var version = "0.2.2"

var roomEncoding = base32.StdEncoding.WithPadding(base32.NoPadding)

type memberView struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Host bool   `json:"host"`
}
type member struct {
	memberView
	sentChat time.Time
}
type message struct {
	ID   uint64 `json:"id"`
	Name string `json:"name"`
	Text string `json:"text"`
	At   int64  `json:"at"`
}
type playback struct {
	Playing   bool    `json:"playing"`
	Position  float64 `json:"position"`
	UpdatedAt int64   `json:"updatedAt"`
	Revision  uint64  `json:"revision"`
}
type movie struct {
	Title   string `json:"title"`
	Version uint64 `json:"version"`
	URL     string `json:"url"`
	file    string
	mime    string
	added   time.Time
	refs    int
	retired bool
}
type room struct {
	code       string
	members    map[string]*member
	order      []string
	chats      []message
	seq        uint64
	guestSeq   uint64
	view       playback
	media      *movie
	serial     uint64
	touched    time.Time
	busy       bool
	cancelWork context.CancelFunc
}
type watchServer struct {
	mu          sync.Mutex
	rooms       map[string]*room
	defaultCode string
	roomMode    roomMode
	public      *url.URL
	ffmpeg      string
	conversions chan struct{}
	tmp         string
	limit       int64
	secure      bool
	now         func() time.Time
	ui          http.Handler
	uploads     chan struct{}
	streams     chan struct{}
	mediaSlots  int
}
type identity struct {
	Code        string `json:"code"`
	Token       string `json:"token"`
	DefaultRoom bool   `json:"defaultRoom,omitempty"`
	ServerURL   string `json:"serverURL,omitempty"`
	memberView
}

func newServer(tmp string, limit int64, secure bool) *watchServer {
	web, err := fs.Sub(assets, "web")
	if err != nil {
		panic(err)
	}
	return &watchServer{
		rooms: make(map[string]*room), roomMode: modeDirect, tmp: tmp, limit: limit, secure: secure, now: time.Now,
		ui: http.FileServer(http.FS(web)), uploads: make(chan struct{}, 2), streams: make(chan struct{}, 32), conversions: make(chan struct{}, 1),
	}
}

func secret(n int) []byte {
	p := make([]byte, n)
	if _, err := rand.Read(p); err != nil {
		panic("secure randomness unavailable")
	}
	return p
}
func apiJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
func problem(w http.ResponseWriter, status int, msg string) {
	apiJSON(w, status, map[string]string{"error": msg})
}
func method(w http.ResponseWriter, methods ...string) {
	w.Header().Set("Allow", strings.Join(methods, ", "))
	problem(w, http.StatusMethodNotAllowed, "Method not allowed.")
}
func readJSON(w http.ResponseWriter, r *http.Request, dest any) bool {
	mt, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || mt != "application/json" {
		problem(w, http.StatusUnsupportedMediaType, "Send application/json.")
		return false
	}
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192))
	d.DisallowUnknownFields()
	if err := d.Decode(dest); err != nil || d.Decode(new(any)) != io.EOF {
		problem(w, http.StatusBadRequest, "Invalid request.")
		return false
	}
	return true
}
func clean(s string, max int) (string, bool) {
	s = strings.TrimSpace(s)
	if len(s) == 0 || len(s) > 4*max || !utf8.ValidString(s) || utf8.RuneCountInString(s) > max {
		return "", false
	}
	for _, c := range s {
		if unicode.IsControl(c) {
			return "", false
		}
	}
	return s, true
}
func (s *watchServer) ownOrigin(r *http.Request) bool {
	if site := r.Header.Get("Sec-Fetch-Site"); site != "" && site != "same-origin" && site != "none" {
		return false
	}
	// Browser HTTP writes carry Origin. CLI requests may omit it; their membership
	// token must still be valid. Forwarded headers are deliberately ignored.
	raw := r.Header.Get("Origin")
	if raw == "" {
		return true
	}
	u, err := url.Parse(raw)
	scheme := "http"
	if s.secure || r.TLS != nil {
		scheme = "https"
	}
	return err == nil && u.Scheme == scheme && u.User == nil && u.Path == "" && u.RawQuery == "" && u.Fragment == "" && strings.EqualFold(u.Host, r.Host)
}
func (s *watchServer) cookie(w http.ResponseWriter, r *http.Request, code, token string, age int) {
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Value: token, Path: "/api/rooms/" + code + "/", HttpOnly: true, Secure: s.secure || r.TLS != nil, SameSite: http.SameSiteStrictMode, MaxAge: age})
}
func tokenFrom(r *http.Request) string {
	if v := r.Header.Get("Authorization"); v != "" {
		if token, ok := strings.CutPrefix(v, "Bearer "); ok {
			return token
		}
		return ""
	}
	if c, err := r.Cookie(sessionCookie); err == nil {
		return c.Value
	}
	return ""
}
func (s *watchServer) discard(file string) {
	// The mutex is held by the caller. On unexpected deletion failure, keep
	// this slot charged so disk usage cannot grow without bound.
	if err := os.Remove(file); err == nil || errors.Is(err, os.ErrNotExist) {
		s.mediaSlots--
	} else {
		log.Print("Unable to remove a temporary media file.")
	}
}
func (s *watchServer) retire(m *movie) {
	if m != nil {
		m.retired = true
		if m.refs == 0 {
			s.discard(m.file)
		}
	}
}
func (s *watchServer) expireLocked(t time.Time) {
	for id, rm := range s.rooms {
		if t.Sub(rm.touched) > roomIdle {
			if rm.cancelWork != nil {
				rm.cancelWork()
			}
			s.retire(rm.media)
			delete(s.rooms, id)
		}
	}
}
func (s *watchServer) sweep(t time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.expireLocked(t)
}

func (s *watchServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self' https://api.github.com; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'")
	h.Set("Cross-Origin-Resource-Policy", "same-origin")
	h.Set("X-Frame-Options", "DENY")
	if !strings.HasPrefix(r.URL.Path, "/api/") {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			method(w, http.MethodGet, http.MethodHead)
			return
		}
		h.Set("Cache-Control", "no-cache")
		if r.URL.Path == "/manifest.webmanifest" {
			h.Set("Content-Type", "application/manifest+json")
		}
		s.ui.ServeHTTP(w, r)
		return
	}
	h.Set("Cache-Control", "no-store")
	if r.Method != http.MethodGet && r.Method != http.MethodHead && !s.ownOrigin(r) {
		problem(w, http.StatusForbidden, "Cross-origin request rejected.")
		return
	}
	if r.URL.Path == "/api/config" {
		if r.Method != http.MethodGet {
			method(w, http.MethodGet)
			return
		}
		s.config(w, r)
		return
	}
	if r.URL.Path == "/api/connect" {
		if r.Method != http.MethodPost {
			method(w, http.MethodPost)
			return
		}
		s.admit(w, r, "", true)
		return
	}
	if r.URL.Path == "/api/rooms" {
		if r.Method != http.MethodPost {
			method(w, http.MethodPost)
			return
		}
		s.admit(w, r, "", false)
		return
	}
	parts := strings.Split(r.URL.Path, "/")
	if len(parts) != 5 || parts[1] != "api" || parts[2] != "rooms" || len(parts[3]) != 13 {
		problem(w, http.StatusNotFound, "Room or route not found.")
		return
	}
	code, action := parts[3], parts[4]
	if _, err := roomEncoding.DecodeString(code); err != nil {
		problem(w, http.StatusNotFound, "Room or route not found.")
		return
	}
	switch action {
	case "join":
		if r.Method != http.MethodPost {
			method(w, http.MethodPost)
			return
		}
		s.admit(w, r, code, false)
	case "state":
		if r.Method != http.MethodGet {
			method(w, http.MethodGet)
			return
		}
		s.state(w, r, code)
	case "media":
		switch r.Method {
		case http.MethodPut:
			s.upload(w, r, code)
		case http.MethodGet, http.MethodHead:
			s.media(w, r, code)
		default:
			method(w, http.MethodGet, http.MethodHead, http.MethodPut)
		}
	case "control", "chat", "leave":
		if r.Method != http.MethodPost {
			method(w, http.MethodPost)
			return
		}
		s.change(w, r, code, action)
	default:
		problem(w, http.StatusNotFound, "Room or route not found.")
	}
}

func (s *watchServer) admit(w http.ResponseWriter, r *http.Request, code string, direct bool) {
	var req struct {
		Name string `json:"name"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	name, ok := clean(req.Name, 24)
	if !ok && strings.TrimSpace(req.Name) != "" {
		problem(w, http.StatusBadRequest, "Enter a display name of 1–24 characters.")
		return
	}
	t := s.now()
	s.mu.Lock()
	// Check and use the mode under the same lock as admission. A terminal
	// switch must not slip in between accepting a route and creating a room.
	if direct && s.roomMode != modeDirect {
		s.mu.Unlock()
		problem(w, http.StatusConflict, "This server uses shared rooms. Create a room or join with its code.")
		return
	}
	if !direct && s.roomMode != modeShared {
		s.mu.Unlock()
		problem(w, http.StatusConflict, "This server uses Direct mode. Connect using the server URL.")
		return
	}
	if direct && !s.directAllowed(r) {
		s.mu.Unlock()
		problem(w, http.StatusForbidden, "Direct room access needs an advertised server address. Ask the administrator.")
		return
	}
	s.expireLocked(t)
	if direct && s.rooms[s.defaultCode] != nil {
		code = s.defaultCode
	}
	rm := s.rooms[code]
	status := http.StatusOK
	if code == "" {
		if len(s.rooms) >= roomLimit {
			s.mu.Unlock()
			problem(w, http.StatusServiceUnavailable, "This server is at its room limit.")
			return
		}
		for {
			code = roomEncoding.EncodeToString(secret(8))
			if s.rooms[code] == nil {
				break
			}
		}
		rm = &room{code: code, members: make(map[string]*member), touched: t, view: playback{UpdatedAt: t.UnixMilli()}}
		s.rooms[code] = rm
		if direct {
			s.defaultCode = code
		}
		status = http.StatusCreated
	} else if rm == nil {
		s.mu.Unlock()
		problem(w, http.StatusNotFound, "Room not found or expired.")
		return
	}
	token := tokenFrom(r)
	if direct && token == "" {
		if cookie, err := r.Cookie(directCookie); err == nil {
			token = cookie.Value
		}
	}
	m := rm.members[token]
	if m == nil {
		if len(rm.members) >= memberLimit {
			s.mu.Unlock()
			problem(w, http.StatusServiceUnavailable, "This room is full.")
			return
		}
		for {
			token = base64.RawURLEncoding.EncodeToString(secret(32))
			if rm.members[token] == nil {
				break
			}
		}
		if name == "" {
			rm.guestSeq++
			name = fmt.Sprintf("Viewer %d", rm.guestSeq)
		}
		m = &member{memberView: memberView{ID: base64.RawURLEncoding.EncodeToString(secret(9)), Name: name, Host: len(rm.order) == 0}}
		rm.members[token] = m
		rm.order = append(rm.order, token)
	}
	rm.touched = t
	out := identity{Code: code, Token: token, DefaultRoom: direct, memberView: m.memberView}
	out.ServerURL = s.advertisedURL(r)
	s.mu.Unlock()
	s.cookie(w, r, code, token, 0)
	if direct {
		s.directSessionCookie(w, r, token, 0)
	}
	apiJSON(w, status, out)
}

// enter must be called with the mutex held.
func (s *watchServer) enter(r *http.Request, code string) (*room, *member, int) {
	t := s.now()
	rm := s.rooms[code]
	if rm == nil {
		return nil, nil, http.StatusNotFound
	}
	if t.Sub(rm.touched) > roomIdle {
		if rm.cancelWork != nil {
			rm.cancelWork()
		}
		s.retire(rm.media)
		delete(s.rooms, code)
		return nil, nil, http.StatusNotFound
	}
	m := rm.members[tokenFrom(r)]
	if m == nil {
		return nil, nil, http.StatusUnauthorized
	}
	rm.touched = t
	return rm, m, 0
}
func enterError(w http.ResponseWriter, n int) {
	if n == http.StatusNotFound {
		problem(w, n, "Room not found or expired.")
		return
	}
	problem(w, n, "Join this room first.")
}
func (s *watchServer) state(w http.ResponseWriter, r *http.Request, code string) {
	s.mu.Lock()
	rm, _, n := s.enter(r, code)
	if n != 0 {
		s.mu.Unlock()
		enterError(w, n)
		return
	}
	members := make([]memberView, 0, len(rm.order))
	for _, token := range rm.order {
		members = append(members, rm.members[token].memberView)
	}
	chats := append(make([]message, 0, len(rm.chats)), rm.chats...)
	var current *movie
	if rm.media != nil {
		copyMedia := *rm.media
		current = &copyMedia
	}
	out := struct {
		Code       string       `json:"code"`
		ServerTime int64        `json:"serverTime"`
		Media      *movie       `json:"media"`
		Playback   playback     `json:"playback"`
		Members    []memberView `json:"members"`
		Messages   []message    `json:"messages"`
	}{code, s.now().UnixMilli(), current, rm.view, members, chats}
	s.mu.Unlock()
	apiJSON(w, http.StatusOK, out)
}
func (s *watchServer) change(w http.ResponseWriter, r *http.Request, code, action string) {
	var control struct {
		Action   string   `json:"action"`
		Position *float64 `json:"position"`
		Version  uint64   `json:"version"`
	}
	var chat struct {
		Text string `json:"text"`
	}
	if action == "control" {
		if !readJSON(w, r, &control) {
			return
		}
		if control.Position == nil || *control.Position < 0 || *control.Position > maxPosition || math.IsNaN(*control.Position) || (control.Action != "play" && control.Action != "pause" && control.Action != "seek") {
			problem(w, http.StatusBadRequest, "Invalid playback position or action.")
			return
		}
	}
	if action == "chat" {
		if !readJSON(w, r, &chat) {
			return
		}
		var ok bool
		if chat.Text, ok = clean(chat.Text, 500); !ok {
			problem(w, http.StatusBadRequest, "Enter a message of 1–500 characters.")
			return
		}
	}
	s.mu.Lock()
	rm, m, n := s.enter(r, code)
	if n != 0 {
		s.mu.Unlock()
		enterError(w, n)
		return
	}
	t := s.now()
	isDirect := code == s.defaultCode
	switch action {
	case "control":
		if rm.media == nil || control.Version != rm.media.Version {
			s.mu.Unlock()
			problem(w, http.StatusConflict, "The room video changed. Try again.")
			return
		}
		rm.view.Position = *control.Position
		rm.view.UpdatedAt = t.UnixMilli()
		rm.view.Revision++
		if control.Action != "seek" {
			rm.view.Playing = control.Action == "play"
		}
	case "chat":
		if t.Sub(m.sentChat) < 400*time.Millisecond {
			s.mu.Unlock()
			problem(w, http.StatusTooManyRequests, "Wait a moment before sending another message.")
			return
		}
		m.sentChat = t
		rm.seq++
		if len(rm.chats) == messageLimit {
			copy(rm.chats, rm.chats[1:])
			rm.chats = rm.chats[:messageLimit-1]
		}
		rm.chats = append(rm.chats, message{rm.seq, m.Name, chat.Text, t.UnixMilli()})
	case "leave":
		if m.Host && rm.cancelWork != nil {
			rm.cancelWork()
		}
		token := tokenFrom(r)
		delete(rm.members, token)
		for i, v := range rm.order {
			if v == token {
				rm.order = append(rm.order[:i], rm.order[i+1:]...)
				break
			}
		}
		if len(rm.order) == 0 {
			s.retire(rm.media)
			delete(s.rooms, code)
		} else if m.Host {
			rm.members[rm.order[0]].Host = true
		}
	}
	s.mu.Unlock()
	if action == "leave" {
		s.cookie(w, r, code, "", -1)
		if isDirect {
			s.directSessionCookie(w, r, "", -1)
		}
	}
	apiJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *watchServer) upload(w http.ResponseWriter, r *http.Request, code string) {
	format, failure, description := s.formatFor(r)
	if failure != 0 {
		problem(w, failure, description)
		return
	}
	if r.ContentLength > s.limit {
		problem(w, http.StatusRequestEntityTooLarge, "Video exceeds this server’s upload limit.")
		return
	}
	reserved := 1
	if format.normalize {
		reserved = 2
	}
	s.mu.Lock()
	rm, m, n := s.enter(r, code)
	if n != 0 {
		s.mu.Unlock()
		enterError(w, n)
		return
	}
	if !m.Host {
		s.mu.Unlock()
		problem(w, http.StatusForbidden, "Only the host can share a video.")
		return
	}
	if rm.busy {
		s.mu.Unlock()
		problem(w, http.StatusConflict, "An upload is already in progress.")
		return
	}
	if s.mediaSlots+reserved > mediaLimit {
		s.mu.Unlock()
		problem(w, http.StatusServiceUnavailable, "Server media storage is busy. Try again.")
		return
	}
	select {
	case s.uploads <- struct{}{}:
	default:
		s.mu.Unlock()
		problem(w, http.StatusServiceUnavailable, "Server upload capacity is busy. Try again.")
		return
	}
	if format.normalize {
		select {
		case s.conversions <- struct{}{}:
		default:
			<-s.uploads
			s.mu.Unlock()
			problem(w, http.StatusServiceUnavailable, "The server is already preparing a video. Try again.")
			return
		}
	}
	workCtx, cancelWork := context.WithCancel(r.Context())
	rm.cancelWork = cancelWork
	rm.busy = true
	s.mediaSlots += reserved
	s.mu.Unlock()
	staged := make([]string, 0, reserved)
	kept := ""
	defer func() {
		cancelWork()
		s.mu.Lock()
		rm.busy = false
		rm.cancelWork = nil
		s.mediaSlots -= reserved - len(staged)
		for _, file := range staged {
			if file != kept {
				s.discard(file)
			}
		}
		s.mu.Unlock()
		if format.normalize {
			<-s.conversions
		}
		<-s.uploads
	}()

	// The server still enforces the normal 30-minute request-body deadline.
	// An approved conversion can write its response after that initial window.
	if format.normalize {
		_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(90 * time.Minute))
	}
	f, err := os.CreateTemp(s.tmp, "movie-source-*")
	if err != nil {
		problem(w, http.StatusServiceUnavailable, "The server cannot store this video.")
		return
	}
	staged = append(staged, f.Name())
	defer f.Close()
	body := http.MaxBytesReader(w, r.Body, s.limit)
	size, err := io.Copy(f, body)
	if err != nil {
		var overflow *http.MaxBytesError
		if errors.As(err, &overflow) {
			problem(w, http.StatusRequestEntityTooLarge, "Video exceeds this server’s upload limit.")
		} else {
			problem(w, http.StatusBadRequest, "The video upload did not finish.")
		}
		return
	}
	if size < 12 || (!format.normalize && !supportedContainer(f, format.outMIME)) {
		problem(w, http.StatusUnsupportedMediaType, "Video container was not recognized.")
		return
	}
	if err := f.Close(); err != nil {
		problem(w, http.StatusServiceUnavailable, "The server cannot store this video.")
		return
	}
	finalPath := f.Name()
	if format.normalize {
		output, err := os.CreateTemp(s.tmp, "movie-encoded-*")
		if err != nil {
			problem(w, http.StatusServiceUnavailable, "The server cannot store this video.")
			return
		}
		staged = append(staged, output.Name())
		defer output.Close()
		err = s.normalize(workCtx, format.demuxer, f.Name(), output)
		if err != nil {
			switch {
			case errors.Is(err, errOutputSize):
				problem(w, http.StatusRequestEntityTooLarge, "The prepared video exceeds this server’s size limit.")
			case errors.Is(err, errOutputDuration):
				problem(w, http.StatusUnprocessableEntity, "Only videos shorter than four hours can be prepared.")
			case r.Context().Err() != nil:
				return
			case errors.Is(err, context.Canceled):
				problem(w, http.StatusConflict, "The upload no longer belongs to the active room host.")
			default:
				problem(w, http.StatusUnprocessableEntity, "This video could not be prepared. Try a supported codec or a smaller MP4.")
			}
			return
		}
		if err = output.Close(); err != nil {
			problem(w, http.StatusServiceUnavailable, "The server cannot store this video.")
			return
		}
		finalPath = output.Name()
	}
	t := s.now()
	s.mu.Lock()
	current, actor, n := s.enter(r, code)
	if n != 0 || current != rm || actor != m || !actor.Host || r.Context().Err() != nil {
		s.mu.Unlock()
		problem(w, http.StatusConflict, "The upload no longer belongs to the active room host.")
		return
	}
	rm.serial++
	rp := &movie{
		Title: format.title, Version: rm.serial,
		URL:  fmt.Sprintf("/api/rooms/%s/media?v=%d", code, rm.serial),
		file: finalPath, mime: format.outMIME, added: t,
	}
	s.retire(rm.media)
	rm.media = rp
	rm.view = playback{Revision: rm.view.Revision + 1, UpdatedAt: t.UnixMilli()}
	kept = finalPath
	// Encode independent exported metadata, so concurrent readers or retirement
	// need not wait for a slow response client while the room mutex is held.
	meta := *rp
	s.mu.Unlock()
	apiJSON(w, http.StatusCreated, &meta)
}
func (s *watchServer) media(w http.ResponseWriter, r *http.Request, code string) {
	s.mu.Lock()
	rm, _, n := s.enter(r, code)
	if n != 0 {
		s.mu.Unlock()
		enterError(w, n)
		return
	}
	m := rm.media
	if m == nil || strconv.FormatUint(m.Version, 10) != r.URL.Query().Get("v") {
		s.mu.Unlock()
		problem(w, http.StatusNotFound, "The current room video is unavailable at this URL.")
		return
	}
	select {
	case s.streams <- struct{}{}:
	default:
		s.mu.Unlock()
		problem(w, http.StatusServiceUnavailable, "Server streaming capacity is busy. Try again.")
		return
	}
	f, err := os.Open(m.file)
	if err == nil {
		m.refs++
	}
	s.mu.Unlock()
	defer func() { <-s.streams }()
	if err != nil {
		problem(w, http.StatusServiceUnavailable, "The server cannot read this video.")
		return
	}
	defer func() {
		_ = f.Close()
		s.mu.Lock()
		m.refs--
		if m.retired && m.refs == 0 {
			s.discard(m.file)
		}
		s.mu.Unlock()
	}()
	w.Header().Set("Content-Type", m.mime)
	http.ServeContent(w, r, "video", m.added, f)
}

func main() {
	l := flag.String("listen", "127.0.0.1:8080", "listen address")
	secure := flag.Bool("secure-cookies", false, "require HTTPS origin and secure cookies (set behind an HTTPS reverse proxy preserving the public Host)")
	mib := flag.Int64("max-upload-mib", 1024, "maximum video size per upload in MiB (1–4096)")
	advertise := flag.String("public-url", "", "copyable HTTPS origin or private LAN HTTP origin for remote room access")
	converter := flag.String("ffmpeg", "", "enable video normalization via this locally installed FFmpeg executable")
	selectedMode := flag.String("room-mode", "direct", "direct: address-only single room; shared: create and join multiple coded rooms")
	interactive := flag.Bool("interactive", false, "enable the local terminal more menu")
	showVersion := flag.Bool("version", false, "print Afterglow version and exit")
	flag.Parse()
	if *showVersion {
		fmt.Println(version)
		return
	}
	mode, modeErr := parseRoomMode(*selectedMode)
	if modeErr != nil {
		log.Fatal(modeErr)
	}
	if *mib < 1 || *mib > 4096 {
		log.Fatal("--max-upload-mib must be between 1 and 4096")
	}
	var public *url.URL
	if *advertise != "" {
		var err error
		public, err = publicOrigin(*advertise)
		if err != nil {
			log.Fatal(err)
		}
		if *secure && public.Scheme != "https" {
			log.Fatal("--secure-cookies requires an HTTPS --public-url")
		}
	}
	ffmpeg := ""
	if *converter != "" {
		var err error
		ffmpeg, err = exec.LookPath(*converter)
		if err != nil {
			log.Fatal("--ffmpeg executable was not found or is not executable")
		}
	}
	listener, err := net.Listen("tcp", *l)
	if err != nil {
		log.Fatal(err)
	}
	defer listener.Close()
	tmp, err := os.MkdirTemp("", "afterglow-media-*")
	if err != nil {
		log.Fatal(err)
	}
	defer os.RemoveAll(tmp)
	h := newServer(tmp, *mib<<20, *secure || (public != nil && public.Scheme == "https"))
	h.public = public
	h.roomMode = mode
	h.ffmpeg = ffmpeg
	srv := &http.Server{
		Addr: *l, Handler: h, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 30 * time.Minute,
		WriteTimeout: 30 * time.Minute, IdleTimeout: 75 * time.Second, MaxHeaderBytes: 16 << 10,
	}
	done := make(chan os.Signal, 1)
	signal.Notify(done, os.Interrupt, syscall.SIGTERM)
	defer signal.Stop(done)
	finished := make(chan struct{})
	tick := time.NewTicker(time.Minute)
	defer tick.Stop()
	go func() {
		for {
			select {
			case t := <-tick.C:
				h.sweep(t)
			case <-finished:
				return
			case <-done:
				_ = srv.Close()
				return
			}
		}
	}()
	defer close(finished)
	log.Printf("Afterglow listening on %s", listener.Addr())
	connectURL := ""
	if public != nil {
		connectURL = public.String()
		log.Print("An advertised URL is reachable by anyone with network access. Restrict access outside your trusted group.")
	} else if local := localAddress(listener.Addr()); local != "" && !*secure {
		connectURL = local
		log.Print("This is a local address; it does not work on other devices. Configure --listen and --public-url for your friends.")
	} else {
		log.Print("Configure --public-url to print the client URL and enable advertised access on this address.")
	}
	h.printRoomStatus(os.Stdout, connectURL)
	if *interactive {
		go h.runConsole(os.Stdin, os.Stdout, connectURL)
	}
	if err := srv.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Printf("Server stopped: %v", err)
		_ = os.RemoveAll(tmp)
		os.Exit(1)
	}
}
