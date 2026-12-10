package main

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// Opt-in test binary used to drive real screen, wait and playback automation
// through the same HTTP handlers and embedded UI as the production binary.
// A trusted local fixture replaces only the outbound HTTP fetch: none of
// this code is compiled into the production server.
func TestBrowserFixtureServer(t *testing.T) {
	addr := os.Getenv("AG_FIXTURE_LISTEN")
	if addr == "" {
		t.Skip("opt-in browser fixture")
	}
	host, _, err := net.SplitHostPort(addr)
	if err != nil || host != "127.0.0.1" {
		t.Fatal("fixture must bind IPv4 loopback only")
	}
	file := os.Getenv("AG_FIXTURE_FILE")
	if file == "" {
		t.Fatal("set AG_FIXTURE_FILE to a synthetic video")
	}
	pub, err := publicOrigin(os.Getenv("AG_FIXTURE_PUBLIC_URL"))
	if err != nil {
		t.Fatal(err)
	}
	mode, err := parseRoomMode(os.Getenv("AG_FIXTURE_MODE"))
	if err != nil {
		t.Fatal(err)
	}
	delay, _ := strconv.Atoi(os.Getenv("AG_FIXTURE_DELAY_MS"))
	if delay < 0 || delay > 10_000 {
		t.Fatal("invalid fixture delay")
	}
	s := newServer(t.TempDir(), 16<<20, pub.Scheme == "https")
	s.roomMode = mode
	s.public = pub
	s.sourceHosts = map[string]bool{"media.example.test": true}
	s.fetchSource = func(ctx context.Context, u *url.URL) (*http.Response, error) {
		select {
		case <-time.After(time.Duration(delay) * time.Millisecond):
		case <-ctx.Done():
			return nil, ctx.Err()
		}
		if u.Path == "/fixture.srt" || u.Path == "/fixture.vtt" {
			typeName := "application/x-subrip"
			content := "1\n00:00:00,000 --> 00:00:30,000\nزیرنویس از لینک\n"
			if u.Path == "/fixture.vtt" {
				typeName = "text/vtt"
				content = "WEBVTT\n\n00:00.000 --> 00:30.000\nزیرنویس از لینک\n"
			}
			return &http.Response{StatusCode: 200, ContentLength: int64(len(content)), Header: http.Header{"Content-Type": {typeName}}, Body: io.NopCloser(strings.NewReader(content))}, nil
		}
		if u.Path != "/fixture.webm" {
			return &http.Response{StatusCode: 404, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(""))}, nil
		}
		f, err := os.Open(file)
		if err != nil {
			return nil, err
		}
		st, err := f.Stat()
		if err != nil {
			_ = f.Close()
			return nil, err
		}
		return &http.Response{StatusCode: 200, ContentLength: st.Size(), Header: http.Header{"Content-Type": {"video/webm"}}, Body: f}, nil
	}
	listener, err := net.Listen("tcp", addr)
	if err != nil {
		t.Fatal(err)
	}
	s.printRoomStatus(os.Stdout, pub.String())
	server := &http.Server{Handler: s, ReadHeaderTimeout: 5 * time.Second}
	if err = server.Serve(listener); err != nil {
		t.Fatal(err)
	}
}

var queueTestMP4 = []byte("\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2")
var queueTestWebM = []byte("\x1a\x45\xdf\xa3----video-media")

type queueTestState struct {
	Media            *movie
	MediaPending     *mediaProposal
	MediaPermissions mediaPermissions
	Playback         playback
}

func TestVideoLinkAndReplacementLifecycle(t *testing.T) {
	s := newSharedServer(t, 1024, false)
	s.sourceHosts = map[string]bool{"media.example.test": true}
	s.fetchSource = func(_ context.Context, u *url.URL) (*http.Response, error) {
		return &http.Response{StatusCode: 200, ContentLength: int64(len(queueTestWebM)), Header: http.Header{"Content-Type": {"video/webm"}}, Body: io.NopCloser(bytes.NewReader(queueTestWebM))}, nil
	}
	srv := httptest.NewServer(s)
	defer srv.Close()
	a, b, c := client(t), client(t), client(t)
	id := admit(t, a, srv.URL, "", "Owner")
	friend := admit(t, b, srv.URL, id.Code, "Friend")
	changeMember(t, a, srv.URL, id.Code, friend.ID, "grant", 200)
	admit(t, c, srv.URL, id.Code, "Third")
	p := "/api/rooms/" + id.Code
	state := func(user *http.Client) queueTestState {
		return decode[queueTestState](t, call(t, user, srv.URL, "GET", p+"/state", nil, nil, 200))
	}
	link := []byte(`{"url":"https://media.example.test/first.webm?secret=clearance","title":"First movie"}`)
	movie1 := decode[movie](t, call(t, a, srv.URL, "POST", p+"/source", jsonHeaders(srv.URL), link, 201))
	for _, user := range []*http.Client{a, b, c} {
		response := call(t, user, srv.URL, "GET", p+"/state", nil, nil, 200)
		if strings.Contains(string(response.body), "clearance") || strings.Contains(string(response.body), "https://media.") {
			t.Fatal("source link was leaked")
		}
		got := decode[queueTestState](t, response)
		if got.Media == nil || got.Media.Version != movie1.Version || got.MediaPending != nil {
			t.Fatalf("bad initial state: %+v", got)
		}
		part := call(t, user, srv.URL, "GET", movie1.URL, map[string]string{"Range": "bytes=0-5"}, nil, 206)
		if !bytes.Equal(part.body, queueTestWebM[:6]) {
			t.Fatal("bad staged stream")
		}
	}
	call(t, c, srv.URL, "POST", p+"/control", jsonHeaders(srv.URL), []byte(fmt.Sprintf(`{"action":"play","position":3,"version":%d}`, movie1.Version)), 200)
	h := map[string]string{"Content-Type": "video/mp4", "X-File-Name": "Second.mp4"}
	proposal := decode[mediaProposal](t, call(t, b, srv.URL, "PUT", p+"/media", h, queueTestMP4, 202))
	if proposal.Status != "ready" || proposal.PushedBy != "Friend" || proposal.Title != "Second.mp4" {
		t.Fatalf("wrong proposal: %+v", proposal)
	}
	command := func(user *http.Client, action string, id uint64, code int) {
		call(t, user, srv.URL, "POST", p+"/media-decision", jsonHeaders(srv.URL), []byte(fmt.Sprintf(`{"action":%q,"id":%d}`, action, id)), code)
	}
	command(b, "approve", proposal.ID, 403)
	command(c, "cancel", proposal.ID, 403)
	command(a, "queue", proposal.ID, 200)
	queued := state(c)
	if queued.MediaPending.Status != "queued" || queued.Media.Version != movie1.Version || !queued.Playback.Playing || queued.Playback.Position != 3 {
		t.Fatalf("queue changed playback: %+v", queued)
	}
	call(t, a, srv.URL, "GET", fmt.Sprintf("%s/media?v=%d", p, proposal.ID), nil, nil, 404)
	command(a, "approve", proposal.ID, 200)
	call(t, b, srv.URL, "GET", movie1.URL, nil, nil, 404)
	after := state(a)
	if after.Media.Version != proposal.ID || after.MediaPending != nil || after.Playback.Playing || after.Playback.Position != 0 || after.MediaPermissions.Remove {
		t.Fatalf("replacement permissions/playback incorrect: %+v", after)
	}
	command(a, "remove", proposal.ID, 403)
	command(b, "remove", movie1.Version, 409)
	command(b, "remove", proposal.ID, 200)
	if after := state(c); after.Media != nil || after.MediaPending != nil {
		t.Fatalf("remove failed: %+v", after)
	}
	if files, err := os.ReadDir(s.tmp); err != nil || len(files) != 0 {
		t.Fatal("retired video was not removed")
	}
}

func TestSourceValidationAndFailureDoNotReplace(t *testing.T) {
	s := newSharedServer(t, 64, false)
	s.sourceHosts = map[string]bool{"media.example.test": true}
	for _, raw := range []string{"http://media.example.test/x", "https://media.example.test:443/x", "https://media.example.test./x", "https://media.example.test.other/x", "https://media.example.test@target.example/x", "https://user:pass@media.example.test/x", "https://media.example.test/x#private", "https://127.0.0.1/x", "https://[::1]/x"} {
		if _, ok := s.sourceURL(raw); ok {
			t.Errorf("accepted %q", raw)
		}
	}
	for _, raw := range []string{"*", "*.example.org", "localhost", "169.254.169.254", "1.example.org:443", "https://example.org", "example.local", "example.internal"} {
		if _, err := parseSourceHosts(raw); err == nil {
			t.Errorf("accepted allowlist %q", raw)
		}
	}
	for _, raw := range []string{"192.168.10.1", "127.0.0.1", "10.0.0.1", "172.16.0.6", "100.64.10.11", "169.254.169.254", "0.1.2.3", "198.18.2.3", "255.255.255.255", "::1", "fc00::1", "::ffff:127.0.0.1", "64:ff9b::a00:1", "fe80::2", "2002:7f00:1::", "2001:db8::1"} {
		if safeSourceIP(netip.MustParseAddr(raw)) {
			t.Errorf("private/reserved address accepted: %s", raw)
		}
	}
	for _, raw := range []string{"8.8.8.8", "2606:4700:4700::1111"} {
		if !safeSourceIP(netip.MustParseAddr(raw)) {
			t.Errorf("public address rejected: %s", raw)
		}
	}
	s.fetchSource = func(ctx context.Context, u *url.URL) (*http.Response, error) {
		header := http.Header{"Content-Type": {"video/mp4"}}
		answer := &http.Response{StatusCode: 200, ContentLength: -1, Header: header, Body: io.NopCloser(bytes.NewReader(queueTestMP4))}
		switch u.Path {
		case "/redirect.mp4":
			answer.StatusCode = 302
			header.Set("Location", "https://other.invalid/private")
		case "/big.mp4":
			answer.Body = io.NopCloser(bytes.NewReader(bytes.Repeat([]byte{1}, 65)))
		case "/html.mp4":
			header.Set("Content-Type", "text/html")
		case "/notmovie.mp4":
			answer.Body = io.NopCloser(strings.NewReader("kind of pretends to be a movie"))
		}
		return answer, nil
	}
	srv := httptest.NewServer(s)
	defer srv.Close()
	a := client(t)
	id := admit(t, a, srv.URL, "", "Owner")
	p := "/api/rooms/" + id.Code
	orig := decode[movie](t, call(t, a, srv.URL, "PUT", p+"/media", map[string]string{"Content-Type": "video/mp4"}, queueTestMP4, 201))
	for path, code := range map[string]int{"buried": 400, "redirect.mp4": 502, "big.mp4": 413, "html.mp4": 415, "notmovie.mp4": 415} {
		source := "https://media.example.test/" + path
		if code == 400 {
			source = "https://other.example.test/denied.mp4"
		}
		call(t, a, srv.URL, "POST", p+"/source", jsonHeaders(srv.URL), []byte(fmt.Sprintf(`{"url":%q}`, source)), code)
		current := decode[queueTestState](t, call(t, a, srv.URL, "GET", p+"/state", nil, nil, 200))
		if current.Media.Version != orig.Version || current.MediaPending != nil {
			t.Fatal("failed source changed current media")
		}
	}
}

func TestProposalCancelDuringTransferKeepsCurrent(t *testing.T) {
	s := newSharedServer(t, 1024, false)
	s.sourceHosts = map[string]bool{"media.example.test": true}
	entered := make(chan struct{})
	s.fetchSource = func(ctx context.Context, _ *url.URL) (*http.Response, error) {
		close(entered)
		<-ctx.Done()
		return nil, ctx.Err()
	}
	srv := httptest.NewServer(s)
	defer srv.Close()
	a, b := client(t), client(t)
	id := admit(t, a, srv.URL, "", "Owner")
	friend := admit(t, b, srv.URL, id.Code, "Friend")
	changeMember(t, a, srv.URL, id.Code, friend.ID, "grant", 200)
	p := "/api/rooms/" + id.Code
	orig := decode[movie](t, call(t, a, srv.URL, "PUT", p+"/media", map[string]string{"Content-Type": "video/mp4"}, queueTestMP4, 201))
	result := make(chan int, 1)
	go func() {
		req, e := http.NewRequest("POST", srv.URL+p+"/source", strings.NewReader(`{"url":"https://media.example.test/slow.mp4"}`))
		if e != nil {
			result <- 0
			return
		}
		req.Header.Set("Content-Type", "application/json")
		res, e := b.Do(req)
		if e != nil {
			result <- 0
			return
		}
		_ = res.Body.Close()
		result <- res.StatusCode
	}()
	select {
	case <-entered:
	case <-time.After(time.Second):
		t.Fatal("transfer did not start")
	}
	current := decode[queueTestState](t, call(t, a, srv.URL, "GET", p+"/state", nil, nil, 200))
	proposal := current.MediaPending
	if proposal == nil || proposal.PushedBy != "Friend" || proposal.Phase != "fetching" || proposal.Progress != nil {
		t.Fatalf("no shared loading state: %+v", proposal)
	}
	call(t, a, srv.URL, "POST", p+"/media-decision", jsonHeaders(srv.URL), []byte(fmt.Sprintf(`{"action":"approve","id":%d}`, proposal.ID)), 409)
	call(t, b, srv.URL, "POST", p+"/media-decision", jsonHeaders(srv.URL), []byte(fmt.Sprintf(`{"action":"cancel","id":%d}`, proposal.ID)), 200)
	select {
	case code := <-result:
		if code != 409 {
			t.Fatalf("canceled transfer HTTP %d", code)
		}
	case <-time.After(time.Second):
		t.Fatal("canceled transfer was not interrupted")
	}
	final := decode[queueTestState](t, call(t, a, srv.URL, "GET", p+"/state", nil, nil, 200))
	if final.Media.Version != orig.Version || final.MediaPending != nil {
		t.Fatal("cancel changed active film")
	}
}

func TestQueuedFinishedFencesAndUnqueuedApprovePlays(t *testing.T) {
	s := newSharedServer(t, 1024, false)
	var now atomic.Int64
	now.Store(1000)
	s.now = func() time.Time { return time.UnixMilli(now.Load()) }
	srv := httptest.NewServer(s)
	defer srv.Close()
	a, b := client(t), client(t)
	id := admit(t, a, srv.URL, "", "Owner")
	friend := admit(t, b, srv.URL, id.Code, "Friend")
	changeMember(t, a, srv.URL, id.Code, friend.ID, "grant", 200)
	p := "/api/rooms/" + id.Code
	state := func(user *http.Client) queueTestState {
		return decode[queueTestState](t, call(t, user, srv.URL, "GET", p+"/state", nil, nil, 200))
	}
	h := map[string]string{"Content-Type": "video/mp4", "X-File-Name": "Video.mp4"}
	m := decode[movie](t, call(t, a, srv.URL, "PUT", p+"/media", h, queueTestMP4, 201))
	q := decode[mediaProposal](t, call(t, b, srv.URL, "PUT", p+"/media", h, queueTestMP4, 202))
	action := func(user *http.Client, name string, proposal uint64, want int) {
		call(t, user, srv.URL, "POST", p+"/media-decision", jsonHeaders(srv.URL), []byte(fmt.Sprintf(`{"action":%q,"id":%d}`, name, proposal)), want)
	}
	ctrl := func(name string) {
		call(t, a, srv.URL, "POST", p+"/control", jsonHeaders(srv.URL), []byte(fmt.Sprintf(`{"action":%q,"position":8.5,"version":%d}`, name, m.Version)), 200)
	}
	finish := func(user *http.Client, proposal, version, revision uint64, position, duration float64, want int) {
		call(t, user, srv.URL, "POST", p+"/media-decision", jsonHeaders(srv.URL), []byte(fmt.Sprintf(`{"action":"finished","id":%d,"version":%d,"revision":%d,"position":%f,"duration":%f}`, proposal, version, revision, position, duration)), want)
	}
	ctrl("play")
	initial := state(a).Playback.Revision
	finish(a, q.ID, m.Version, initial, 10, 10, 409) // Not queued.
	action(a, "queue", q.ID, 200)
	finish(b, q.ID, m.Version, initial, 10, 10, 403)
	finish(a, q.ID+1, m.Version, initial, 10, 10, 409)
	finish(a, q.ID, m.Version+1, initial, 10, 10, 409)
	finish(a, q.ID, m.Version, initial, 9, 10, 400)
	finish(a, q.ID, m.Version, initial, 10, 10, 409) // Too early on room clock.
	ctrl("pause")
	finish(a, q.ID, m.Version, state(a).Playback.Revision, 10, 10, 409)
	ctrl("play")
	revision := state(a).Playback.Revision
	now.Add(1500)
	finish(a, q.ID, m.Version, initial, 10, 10, 409) // Current playing, old revision.
	if got := state(b); got.Media.Version != m.Version || got.MediaPending.Status != "queued" {
		t.Fatal("stale command changed the room")
	}
	finish(a, q.ID, m.Version, revision, 10, 10, 200)
	if got := state(b); got.Media.Version != q.ID || got.MediaPending != nil || got.Playback.Playing || got.Playback.Position != 0 {
		t.Fatalf("auto-advance did not load paused: %+v", got)
	}
	finish(a, q.ID, m.Version, revision, 10, 10, 409) // Repeated event cannot advance again.
	next := decode[mediaProposal](t, call(t, a, srv.URL, "PUT", p+"/media", h, queueTestMP4, 202))
	action(b, "approve", next.ID, 200)
	if got := state(b); got.Media.Version != next.ID || !got.Playback.Playing || got.Playback.Position != 0 {
		t.Fatalf("explicit replacement did not start shared playback: %+v", got)
	}
	finish(a, q.ID, m.Version, revision, 10, 10, 409) // Even if returning as manager.
}
