package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"math"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path"
	"strings"
	"time"
)

// These are the only proposal fields exposed to room participants. Linked
// source URLs and user credentials are never put into room state or logs.
type mediaProposal struct {
	ID        uint64 `json:"id"`
	Title     string `json:"title"`
	PushedBy  string `json:"pushedBy"`
	Kind      string `json:"kind"`
	Status    string `json:"status"`
	Phase     string `json:"phase"`
	Progress  *int   `json:"progress"`
	owner     string
	candidate *movie
}

type mediaPermissions struct {
	Offer  bool `json:"offer"`
	Decide bool `json:"decide"`
	Cancel bool `json:"cancel"`
	Remove bool `json:"remove"`
	Links  bool `json:"links"`
}

// The current sharer approves replacements. A Shared host can also manage
// the room's video, even if a contributor is no longer present or permitted.
func (s *watchServer) mayReplace(rm *room, m *member) bool {
	if !m.CanAddMedia {
		return false
	}
	if rm.media == nil {
		return true
	}
	for _, existing := range rm.members {
		if existing.ID == rm.media.owner && existing.CanAddMedia {
			return m == existing
		}
	}
	return m.Host
}

func (s *watchServer) clearProposal(rm *room) {
	if rm.cancelWork != nil {
		rm.cancelWork()
	}
	if rm.pending != nil {
		s.retire(rm.pending.candidate)
		rm.pending = nil
	}
}

func (s *watchServer) activate(rm *room, item *movie) {
	s.retire(rm.media)
	rm.media = item
	rm.view = playback{Revision: rm.view.Revision + 1, UpdatedAt: s.now().UnixMilli()}
}

func (s *watchServer) mediaAction(w http.ResponseWriter, r *http.Request, code string) {
	var request struct {
		Action   string  `json:"action"`
		ID       uint64  `json:"id"`
		Version  uint64  `json:"version"`
		Revision uint64  `json:"revision"`
		Position float64 `json:"position"`
		Duration float64 `json:"duration"`
	}
	if !readJSON(w, r, &request) {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	rm, m, n := s.enter(r, code)
	if n != 0 {
		enterError(w, n)
		return
	}
	manage := s.mayReplace(rm, m)
	if request.Action == "remove" {
		if !manage {
			problem(w, http.StatusForbidden, "Only the current video sharer can remove it.")
			return
		}
		// Also keep an old button from removing a newly selected film.
		if rm.media == nil || rm.media.Version != request.ID {
			problem(w, http.StatusConflict, "The room video changed. Try again.")
			return
		}
		s.clearProposal(rm)
		s.activate(rm, nil)
		apiJSON(w, http.StatusOK, map[string]bool{"ok": true})
		return
	}
	p := rm.pending
	if p == nil || p.ID != request.ID {
		problem(w, http.StatusConflict, "This proposal is no longer available.")
		return
	}
	switch request.Action {
	case "finished":
		// Browser duration is an input, not a server-side media probe. The
		// already-authorized manager can also load a queued film manually.
		// Fence automatic reports against every independent state change.
		if !manage {
			problem(w, http.StatusForbidden, "Only the current video sharer can advance the queue.")
			return
		}
		if rm.media == nil || p.Status != "queued" || p.candidate == nil || request.Version != rm.media.Version ||
			request.Revision != rm.view.Revision || !rm.view.Playing {
			problem(w, http.StatusConflict, "The active screening or queue changed.")
			return
		}
		if !(request.Duration > 0 && request.Duration <= maxPosition) ||
			request.Position < 0 || math.Abs(request.Position-request.Duration) > .35 {
			problem(w, http.StatusBadRequest, "The video has not reached its end.")
			return
		}
		expected := rm.view.Position + math.Max(0, float64(s.now().UnixMilli()-rm.view.UpdatedAt)/1000)
		if expected < request.Duration-.8 || expected > request.Duration+25 {
			problem(w, http.StatusConflict, "The shared timeline is not near the video end.")
			return
		}
		s.activate(rm, p.candidate)
		rm.pending = nil
	case "approve", "queue":
		if !manage {
			problem(w, http.StatusForbidden, "Only the current video sharer can approve a replacement.")
			return
		}
		if (p.Status != "ready" && p.Status != "queued") || p.candidate == nil {
			problem(w, http.StatusConflict, "Wait for the video to finish preparing.")
			return
		}
		if request.Action == "queue" {
			p.Status = "queued"
			p.Phase = "queued"
		} else {
			// Explicit replace-and-play on an unqueued proposal is the
			// only action that starts the new film without a Play press.
			replaceAndPlay := p.Status == "ready"
			s.activate(rm, p.candidate)
			rm.view.Playing = replaceAndPlay
			rm.pending = nil
		}
	case "reject":
		if !manage {
			problem(w, http.StatusForbidden, "Only the current video sharer can decline a replacement.")
			return
		}
		s.clearProposal(rm)
	case "cancel":
		if p.owner != m.ID {
			problem(w, http.StatusForbidden, "Only the person who added this proposal can cancel it.")
			return
		}
		s.clearProposal(rm)
	default:
		problem(w, http.StatusBadRequest, "Unknown video action.")
		return
	}
	apiJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// Update room-wide progress without holding the room lock on each write.
type proposalWriter struct {
	out            io.Writer
	total, written int64
	set            func(int)
	last           time.Time
}

func (p *proposalWriter) Write(b []byte) (int, error) {
	n, err := p.out.Write(b)
	p.written += int64(n)
	if p.total > 0 && (p.written >= p.total || time.Since(p.last) >= 500*time.Millisecond) {
		pct := int(p.written * 100 / p.total)
		if pct > 100 {
			pct = 100
		}
		p.set(pct)
		p.last = time.Now()
	}
	return n, err
}

type mediaInput struct {
	kind, title string
	source      *url.URL
	format      uploadFormat
}

func (s *watchServer) upload(w http.ResponseWriter, r *http.Request, code string) {
	format, status, msg := s.formatFor(r)
	if status != 0 {
		problem(w, status, msg)
		return
	}
	if r.ContentLength > s.limit {
		problem(w, http.StatusRequestEntityTooLarge, "Video exceeds this server’s upload limit.")
		return
	}
	s.ingest(w, r, code, mediaInput{kind: "file", title: format.title, format: format})
}

func (s *watchServer) importSource(w http.ResponseWriter, r *http.Request, code string) {
	var request struct {
		URL   string `json:"url"`
		Title string `json:"title"`
	}
	if !readJSON(w, r, &request) {
		return
	}
	// Membership precedes the allowlist check so unauthenticated callers
	// cannot discover which hosts the operator lets the room fetch.
	s.mu.Lock()
	_, actor, memberStatus := s.enter(r, code)
	canAdd := memberStatus == 0 && actor.CanAddMedia
	s.mu.Unlock()
	if memberStatus != 0 {
		enterError(w, memberStatus)
		return
	}
	if !canAdd {
		problem(w, http.StatusForbidden, "Ask the host for permission to add a video.")
		return
	}
	if len(s.sourceHosts) == 0 {
		problem(w, http.StatusForbidden, "Link import is disabled on this server.")
		return
	}
	u, ok := s.sourceURL(request.URL)
	if !ok {
		problem(w, http.StatusBadRequest, "Use a direct HTTPS video link from a server-approved host, without a port, credentials, or fragment.")
		return
	}
	title := "Video from " + u.Host
	if strings.TrimSpace(request.Title) != "" {
		if title, ok = clean(request.Title, 96); !ok {
			problem(w, http.StatusBadRequest, "Enter a title of 1–96 characters.")
			return
		}
	}
	s.ingest(w, r, code, mediaInput{kind: "link", title: title, source: u})
}

func (s *watchServer) ingest(w http.ResponseWriter, r *http.Request, code string, in mediaInput) {
	isLink := in.source != nil
	reserved := 1
	conversionReserved := in.format.normalize || isLink && s.ffmpeg != ""
	if conversionReserved {
		reserved = 2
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
		problem(w, http.StatusForbidden, "Ask the host for permission to add a video.")
		return
	}
	if rm.busy || rm.pending != nil {
		s.mu.Unlock()
		problem(w, http.StatusConflict, "Another video is already being prepared or awaiting a decision.")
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
	if conversionReserved {
		select {
		case s.conversions <- struct{}{}:
		default:
			<-s.uploads
			s.mu.Unlock()
			problem(w, http.StatusServiceUnavailable, "The server is already preparing a video. Try again.")
			return
		}
	}
	ctx, cancel := context.WithCancel(r.Context())
	rm.serial++
	phase := "uploading"
	total := r.ContentLength
	if isLink {
		phase = "fetching"
		total = -1
	}
	p := &mediaProposal{ID: rm.serial, Title: in.title, PushedBy: m.Name, Kind: in.kind, Status: "preparing", Phase: phase, owner: m.ID}
	if total > 0 {
		zero := 0
		p.Progress = &zero
	}
	replacementNeedsApproval := !s.mayReplace(rm, m)
	rm.pending = p
	rm.cancelWork = cancel
	rm.busy = true
	s.mediaSlots += reserved
	s.mu.Unlock()
	staged := make([]string, 0, reserved)
	kept := ""
	defer func() {
		cancel()
		s.mu.Lock()
		rm.busy = false
		rm.cancelWork = nil
		if rm.pending == p && p.Status == "preparing" {
			rm.pending = nil
		}
		s.mediaSlots -= reserved - len(staged)
		for _, file := range staged {
			if file != kept {
				s.discard(file)
			}
		}
		s.mu.Unlock()
		if conversionReserved {
			<-s.conversions
		}
		<-s.uploads
	}()
	if conversionReserved {
		_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(90 * time.Minute))
	}
	var body io.Reader
	format := in.format
	limitError := "Video exceeds this server’s upload limit."
	if isLink {
		limitedCtx, stop := context.WithTimeout(ctx, maxSourceTime)
		defer stop()
		fetch := s.fetchSource
		if fetch == nil {
			fetch = fetchVideoSource
		}
		upstream, err := fetch(limitedCtx, in.source)
		if err != nil {
			if ctx.Err() != nil {
				problem(w, http.StatusConflict, "Video preparation was canceled.")
				return
			}
			problem(w, http.StatusBadGateway, "Could not fetch the video link. Check that the direct file is accessible.")
			return
		}
		defer upstream.Body.Close()
		if upstream.StatusCode != http.StatusOK || (upstream.Header.Get("Content-Encoding") != "" && upstream.Header.Get("Content-Encoding") != "identity") {
			problem(w, http.StatusBadGateway, "The link must return a complete video file without a redirect, login, or other intermediate page.")
			return
		}
		mt, _, err := mime.ParseMediaType(upstream.Header.Get("Content-Type"))
		if err != nil {
			problem(w, http.StatusUnsupportedMediaType, "The link did not return a supported video file.")
			return
		}
		hint := &http.Request{Header: make(http.Header)}
		hint.Header.Set("Content-Type", mt)
		ext := path.Ext(in.source.Path)
		if inputDemuxer[strings.TrimPrefix(strings.ToLower(ext), ".")] != "" {
			hint.Header.Set("X-File-Name", "video"+url.PathEscape(ext))
		}
		var status int
		format, status, _ = s.formatFor(hint)
		if status != 0 {
			problem(w, status, "The link did not return a supported video file, or this server cannot convert it.")
			return
		}
		limitError = "Linked video exceeds this server’s size limit."
		if upstream.ContentLength > s.limit {
			problem(w, http.StatusRequestEntityTooLarge, limitError)
			return
		}
		total = upstream.ContentLength
		body = io.LimitReader(upstream.Body, s.limit+1)
	} else {
		controller := http.NewResponseController(w)
		cancelledRead := make(chan struct{})
		stopRead := context.AfterFunc(ctx, func() {
			_ = controller.SetReadDeadline(time.Now())
			close(cancelledRead)
		})
		defer func() {
			if !stopRead() {
				<-cancelledRead
			}
		}()
		body = http.MaxBytesReader(w, r.Body, s.limit)
	}
	f, err := os.CreateTemp(s.tmp, "movie-source-*")
	if err != nil {
		problem(w, http.StatusServiceUnavailable, "The server cannot store this video.")
		return
	}
	staged = append(staged, f.Name())
	defer f.Close()
	markProgress := func(phase string, value *int) {
		s.mu.Lock()
		defer s.mu.Unlock()
		if rm.pending == p && p.Status == "preparing" {
			p.Phase = phase
			p.Progress = value
		}
	}
	if total > 0 {
		zero := 0
		markProgress(phase, &zero)
	}
	size, err := io.Copy(&proposalWriter{
		out: f, total: total, set: func(percent int) { markProgress(phase, &percent) },
	}, body)
	if ctx.Err() != nil {
		problem(w, http.StatusConflict, "Video preparation was canceled.")
		return
	}
	var overflow *http.MaxBytesError
	if size > s.limit || errors.As(err, &overflow) {
		problem(w, http.StatusRequestEntityTooLarge, limitError)
		return
	}
	if err != nil {
		problem(w, http.StatusBadGateway, "The video transfer did not finish.")
		return
	}
	if size < 12 || (!format.normalize && !supportedContainer(f, format.outMIME)) {
		problem(w, http.StatusUnsupportedMediaType, "Video container was not recognized.")
		return
	}
	if err = f.Close(); err != nil {
		problem(w, http.StatusServiceUnavailable, "The server cannot store this video.")
		return
	}
	finalPath := f.Name()
	if format.normalize {
		markProgress("converting", nil)
		output, err := os.CreateTemp(s.tmp, "movie-ready-*")
		if err != nil {
			problem(w, http.StatusServiceUnavailable, "The server cannot store the prepared video.")
			return
		}
		staged = append(staged, output.Name())
		defer output.Close()
		if err = s.normalize(ctx, format.demuxer, f.Name(), output); err != nil {
			switch {
			case errors.Is(err, errOutputSize):
				problem(w, http.StatusRequestEntityTooLarge, "The prepared video exceeds this server’s size limit.")
			case errors.Is(err, errOutputDuration):
				problem(w, http.StatusUnprocessableEntity, "Only videos shorter than four hours can be prepared.")
			case errors.Is(err, context.Canceled):
				problem(w, http.StatusConflict, "Video preparation was canceled.")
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
	s.mu.Lock()
	current, actor, n := s.enter(r, code)
	if n != 0 || current != rm || actor != m || !actor.CanAddMedia || rm.pending != p || ctx.Err() != nil {
		s.mu.Unlock()
		problem(w, http.StatusConflict, "Video preparation was canceled.")
		return
	}
	item := &movie{
		Title: in.title, Version: p.ID, URL: fmt.Sprintf("/api/rooms/%s/media?v=%d", code, p.ID),
		file: finalPath, mime: format.outMIME, added: s.now(), owner: m.ID,
	}
	kept = finalPath
	if replacementNeedsApproval && rm.media != nil {
		p.candidate = item
		p.Status = "ready"
		p.Phase = "ready"
		p.Progress = nil
		meta := *p
		s.mu.Unlock()
		apiJSON(w, http.StatusAccepted, &meta)
	} else {
		s.activate(rm, item)
		rm.pending = nil
		meta := *item
		s.mu.Unlock()
		apiJSON(w, http.StatusCreated, &meta)
	}
}
