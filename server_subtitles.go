package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

const maxCaptionBytes = 512 << 10
const maxRoomTracks = 6

var captionLanguage = regexp.MustCompile(`^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8}){0,3}$`)
var captionTimeLine = regexp.MustCompile(`(?m)^\s*(?:\d{2,3}:)?\d{2}:\d{2}[.,]\d{3}[ \t]+-->[ \t]+(?:\d{2,3}:)?\d{2}:\d{2}[.,]\d{3}(?:[ \t].*)?$`)

type subtitleInfo struct {
	ID       uint64 `json:"id"`
	Title    string `json:"title"`
	Language string `json:"language"`
	Type     string `json:"type"`
}

type sharedSubtitle struct {
	subtitleInfo
	Text string `json:"text"`
}

func (s *watchServer) subtitles(w http.ResponseWriter, r *http.Request, code string) {
	switch r.Method {
	case http.MethodGet:
		s.getSubtitles(w, r, code)
	case http.MethodPost:
		s.addSubtitle(w, r, code)
	default:
		method(w, http.MethodGet, http.MethodPost)
	}
}

func (s *watchServer) getSubtitles(w http.ResponseWriter, r *http.Request, code string) {
	q := r.URL.Query()
	s.mu.Lock()
	rm, _, n := s.enter(r, code)
	if n != 0 {
		s.mu.Unlock()
		enterError(w, n)
		return
	}
	current := rm.media
	if !q.Has("id") {
		result := struct {
			Version uint64         `json:"version"`
			Tracks  []subtitleInfo `json:"tracks"`
		}{Tracks: []subtitleInfo{}}
		if current != nil {
			result.Version = current.Version
			for _, track := range current.tracks {
				result.Tracks = append(result.Tracks, track.subtitleInfo)
			}
		}
		s.mu.Unlock()
		apiJSON(w, http.StatusOK, result)
		return
	}
	id, idErr := strconv.ParseUint(q.Get("id"), 10, 64)
	ver, verErr := strconv.ParseUint(q.Get("version"), 10, 64)
	if idErr != nil || verErr != nil || id == 0 || ver == 0 {
		s.mu.Unlock()
		problem(w, http.StatusBadRequest, "Choose a track from the current video.")
		return
	}
	if current == nil || current.Version != ver {
		s.mu.Unlock()
		problem(w, http.StatusConflict, "The room video changed. Choose a subtitle again.")
		return
	}
	for _, track := range current.tracks {
		if track.ID == id {
			s.mu.Unlock()
			apiJSON(w, http.StatusOK, track)
			return
		}
	}
	s.mu.Unlock()
	problem(w, http.StatusNotFound, "Subtitle track not found.")
}

func (s *watchServer) addSubtitle(w http.ResponseWriter, r *http.Request, code string) {
	ct, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || ct != "application/json" {
		problem(w, http.StatusUnsupportedMediaType, "Send application/json.")
		return
	}
	s.mu.Lock()
	rm, m, n := s.enter(r, code)
	if n != 0 {
		s.mu.Unlock()
		enterError(w, n)
		return
	}
	if !m.CanAddMedia {
		s.mu.Unlock()
		problem(w, http.StatusForbidden, "Ask the host for permission to share subtitles.")
		return
	}
	if rm.media == nil {
		s.mu.Unlock()
		problem(w, http.StatusConflict, "Add a video before sharing subtitles.")
		return
	}
	if s.captionWrites >= 4 {
		s.mu.Unlock()
		problem(w, http.StatusServiceUnavailable, "Subtitle capacity is busy. Try again.")
		return
	}
	current := rm.media
	s.captionWrites++
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		s.captionWrites--
		s.mu.Unlock()
	}()

	var input struct {
		Version  uint64 `json:"version"`
		Title    string `json:"title"`
		Language string `json:"language"`
		Type     string `json:"type"`
		Text     string `json:"text"`
		URL      string `json:"url"`
	}
	// The body also contains JSON escaping and short metadata.
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4*maxCaptionBytes+4096))
	d.DisallowUnknownFields()
	err = d.Decode(&input)
	if err == nil {
		if tail := d.Decode(new(any)); tail != io.EOF {
			err = errors.New("trailing data")
		}
	}
	var overflow *http.MaxBytesError
	if errors.As(err, &overflow) || len(input.Text) > maxCaptionBytes {
		problem(w, http.StatusRequestEntityTooLarge, "Room subtitle files must be 512 KB or smaller.")
		return
	}
	if err != nil {
		problem(w, http.StatusBadRequest, "Invalid subtitle request.")
		return
	}
	if input.Version != current.Version {
		problem(w, http.StatusConflict, "The room video changed. Choose a subtitle again.")
		return
	}
	format := strings.ToLower(strings.TrimSpace(input.Type))
	if input.URL != "" {
		if input.Text != "" {
			problem(w, http.StatusBadRequest, "Choose either a subtitle file or a link.")
			return
		}
		if len(s.sourceHosts) == 0 {
			problem(w, http.StatusForbidden, "Link import is disabled on this server.")
			return
		}
		u, valid := s.sourceURL(input.URL)
		if !valid {
			problem(w, http.StatusBadRequest, "Use a direct HTTPS subtitle link from a server-approved host.")
			return
		}
		if format != "" && format != "srt" && format != "vtt" {
			problem(w, http.StatusBadRequest, "Use a direct SRT or WebVTT subtitle link.")
			return
		}
		if strings.TrimSpace(input.Title) == "" {
			input.Title = "Linked subtitles"
		}
		var status int
		var detail string
		input.Text, format, status, detail = s.fetchSubtitle(r.Context(), u, format)
		if status != 0 {
			problem(w, status, detail)
			return
		}
	}
	title, ok := clean(input.Title, 96)
	lang := strings.TrimSpace(input.Language)
	text := strings.TrimSpace(strings.TrimPrefix(input.Text, "\ufeff"))
	text = strings.NewReplacer("\r\n", "\n", "\r", "\n").Replace(text)
	if !ok || (lang != "" && !captionLanguage.MatchString(lang)) ||
		(format != "vtt" && format != "srt") || !utf8.ValidString(text) || strings.ContainsRune(text, 0) ||
		(format == "vtt" && !strings.HasPrefix(text, "WEBVTT\n") && !strings.HasPrefix(text, "WEBVTT ")) ||
		!captionTimeLine.MatchString(text) {
		problem(w, http.StatusUnprocessableEntity, "Use a readable UTF-8 SRT or WebVTT subtitle file.")
		return
	}
	s.mu.Lock()
	live, actor, n := s.enter(r, code)
	if n != 0 || live != rm || actor != m || !actor.CanAddMedia || rm.media != current {
		s.mu.Unlock()
		problem(w, http.StatusConflict, "The room video changed. Choose a subtitle again.")
		return
	}
	if len(current.tracks) >= maxRoomTracks {
		s.mu.Unlock()
		problem(w, http.StatusConflict, "This video already has six shared subtitle tracks.")
		return
	}
	info := subtitleInfo{ID: uint64(len(current.tracks) + 1), Title: title, Language: lang, Type: format}
	current.tracks = append(current.tracks, sharedSubtitle{subtitleInfo: info, Text: text})
	s.mu.Unlock()
	apiJSON(w, http.StatusCreated, info)
}

func (s *watchServer) fetchSubtitle(parent context.Context, u *url.URL, format string) (string, string, int, string) {
	ctx, cancel := context.WithTimeout(parent, 25*time.Second)
	defer cancel()
	var upstream *http.Response
	var err error
	if s.fetchSource != nil {
		upstream, err = s.fetchSource(ctx, u)
	} else {
		upstream, err = fetchTrustedSource(ctx, u, "text/vtt, application/x-subrip, text/plain, application/octet-stream")
	}
	if err != nil {
		return "", "", http.StatusBadGateway, "Could not fetch the subtitle link."
	}
	defer upstream.Body.Close()
	encoding := upstream.Header.Get("Content-Encoding")
	if upstream.StatusCode != http.StatusOK || (encoding != "" && encoding != "identity") {
		return "", "", http.StatusBadGateway, "The subtitle link must return a file without a redirect or login."
	}
	if upstream.ContentLength > maxCaptionBytes {
		return "", "", http.StatusRequestEntityTooLarge, "Room subtitle files must be 512 KB or smaller."
	}
	content := upstream.Header.Get("Content-Type")
	mediaType, _, err := mime.ParseMediaType(content)
	if (content != "" && err != nil) || (mediaType != "" && mediaType != "text/vtt" &&
		mediaType != "application/x-subrip" && mediaType != "application/srt" &&
		mediaType != "text/srt" && mediaType != "text/plain" && mediaType != "application/octet-stream") {
		return "", "", http.StatusUnsupportedMediaType, "The link must return an SRT or WebVTT subtitle file, not a web page."
	}
	data, err := io.ReadAll(io.LimitReader(upstream.Body, maxCaptionBytes+1))
	if len(data) > maxCaptionBytes {
		return "", "", http.StatusRequestEntityTooLarge, "Room subtitle files must be 512 KB or smaller."
	}
	if err != nil || !utf8.Valid(data) {
		return "", "", http.StatusUnprocessableEntity, "The linked subtitle could not be read as UTF-8."
	}
	text := string(data)
	if format == "" {
		switch {
		case mediaType == "text/vtt", strings.EqualFold(path.Ext(u.Path), ".vtt"), strings.HasPrefix(strings.TrimPrefix(text, "\ufeff"), "WEBVTT"):
			format = "vtt"
		default:
			format = "srt"
		}
	}
	return text, format, 0, ""
}
