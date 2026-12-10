package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

type testState struct {
	Code       string       `json:"code"`
	ServerTime int64        `json:"serverTime"`
	Media      *movie       `json:"media"`
	Playback   playback     `json:"playback"`
	Members    []memberView `json:"members"`
	Messages   []message    `json:"messages"`
}
type testResponse struct {
	headers http.Header
	body    []byte
}

func call(t *testing.T, client *http.Client, base, method, route string, headers map[string]string, body []byte, want int) testResponse {
	t.Helper()
	req, err := http.NewRequest(method, base+route, bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != want {
		t.Fatalf("%s %s: got %d want %d: %s", method, route, res.StatusCode, want, b)
	}
	return testResponse{res.Header, b}
}
func decode[T any](t *testing.T, r testResponse) T {
	t.Helper()
	var v T
	if err := json.Unmarshal(r.body, &v); err != nil {
		t.Fatal(err, string(r.body))
	}
	return v
}
func client(t *testing.T) *http.Client {
	t.Helper()
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	return &http.Client{Jar: jar, Timeout: 3 * time.Second}
}
func jsonHeaders(base string) map[string]string {
	return map[string]string{"Content-Type": "application/json", "Origin": base, "Sec-Fetch-Site": "same-origin"}
}
func admit(t *testing.T, c *http.Client, base, code, name string) identity {
	t.Helper()
	route, want := "/api/rooms", http.StatusCreated
	if code != "" {
		route, want = route+"/"+code+"/join", http.StatusOK
	}
	b, _ := json.Marshal(map[string]string{"name": name})
	r := call(t, c, base, "POST", route, jsonHeaders(base), b, want)
	got := decode[identity](t, r)
	if got.Name != name || len(got.Code) != 13 || got.ID == "" || len(got.Token) != 43 || got.Host != (code == "") {
		t.Fatalf("invalid identity for %s", name)
	}
	attr := r.headers.Get("Set-Cookie")
	for _, p := range []string{"HttpOnly", "SameSite=Strict", "Path=/api/rooms/" + got.Code + "/"} {
		if !strings.Contains(attr, p) {
			t.Fatalf("missing cookie attribute %q", p)
		}
	}
	return got
}

func newSharedServer(t *testing.T, limit int64, secure bool) *watchServer {
	t.Helper()
	s := newServer(t.TempDir(), limit, secure)
	if err := s.switchMode(modeShared); err != nil {
		t.Fatal(err)
	}
	return s
}

func TestTwoViewersPlaybackChatAndRanges(t *testing.T) {
	s := newSharedServer(t, 1024, false)
	ts := httptest.NewServer(s)
	defer ts.Close()
	a, b, visitor := client(t), client(t), client(t)
	host := admit(t, a, ts.URL, "", "Director")
	guest := admit(t, b, ts.URL, host.Code, "Encore")
	roomPath := "/api/rooms/" + host.Code
	state := func(c *http.Client) testState {
		return decode[testState](t, call(t, c, ts.URL, "GET", roomPath+"/state", nil, nil, 200))
	}
	first := state(b)
	if first.Code != host.Code || len(first.Members) != 2 || first.Media != nil || first.Playback.Playing || first.Members[1].ID != guest.ID || len(first.Messages) != 0 {
		t.Fatalf("initial state: %+v", first)
	}
	call(t, visitor, ts.URL, "GET", roomPath+"/state", nil, nil, 401)
	video := []byte("\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2")
	h := map[string]string{"Content-Type": "video/mp4", "X-File-Name": "Moon%20%2B%20Stars.mp4", "Origin": ts.URL}
	call(t, b, ts.URL, "PUT", roomPath+"/media", h, video, 403)
	file := decode[movie](t, call(t, a, ts.URL, "PUT", roomPath+"/media", h, video, 201))
	if file.Title != "Moon + Stars.mp4" || file.Version != 1 || !strings.HasSuffix(file.URL, "?v=1") {
		t.Fatalf("bad media metadata: %+v", file)
	}
	call(t, visitor, ts.URL, "GET", file.URL, nil, nil, 401)
	other := admit(t, visitor, ts.URL, "", "Different room")
	call(t, visitor, ts.URL, "GET", file.URL, map[string]string{"Authorization": "Bearer " + other.Token}, nil, 401)
	call(t, b, ts.URL, "GET", roomPath+"/media?v=2", nil, nil, 404)
	full := call(t, b, ts.URL, "GET", file.URL, nil, nil, 200)
	if !bytes.Equal(full.body, video) || full.headers.Get("Content-Type") != "video/mp4" || full.headers.Get("Cache-Control") != "no-store" {
		t.Fatalf("unexpected full video response")
	}
	part := call(t, b, ts.URL, "GET", file.URL, map[string]string{"Range": "bytes=4-7"}, nil, 206)
	if string(part.body) != "ftyp" || part.headers.Get("Content-Range") != "bytes 4-7/24" {
		t.Fatalf("unexpected byte range: %q, %q", part.body, part.headers.Get("Content-Range"))
	}
	head := call(t, b, ts.URL, "HEAD", file.URL, nil, nil, 200)
	if len(head.body) != 0 || head.headers.Get("Content-Length") != "24" || head.headers.Get("Accept-Ranges") != "bytes" {
		t.Fatalf("unexpected HEAD metadata")
	}
	call(t, b, ts.URL, "GET", file.URL, map[string]string{"Range": "bytes=9999-"}, nil, 416)

	ctrl := func(c *http.Client, act string, pos float64, version int, want int) {
		body := []byte(fmt.Sprintf(`{"action":%q,"position":%f,"version":%d}`, act, pos, version))
		call(t, c, ts.URL, "POST", roomPath+"/control", jsonHeaders(ts.URL), body, want)
	}
	ctrl(a, "play", 3.5, 1, 200)
	x := state(b)
	if !x.Playback.Playing || x.Playback.Position != 3.5 || x.Playback.UpdatedAt > x.ServerTime {
		t.Fatalf("bad play state: %+v", x.Playback)
	}
	ctrl(b, "seek", 9, 1, 200)
	y := state(a)
	if !y.Playback.Playing || y.Playback.Position != 9 || y.Playback.Revision <= x.Playback.Revision {
		t.Fatalf("bad seek state: %+v", y.Playback)
	}
	ctrl(b, "pause", 9.25, 1, 200)
	z := state(a)
	if z.Playback.Playing || z.Playback.Position != 9.25 || z.Playback.Revision <= y.Playback.Revision {
		t.Fatalf("bad pause state: %+v", z.Playback)
	}
	ctrl(b, "play", 5, 0, 409)
	ctrl(b, "seek", -1, 1, 400)

	msg := []byte(`{"text":"🍿 Great scene!"}`)
	call(t, b, ts.URL, "POST", roomPath+"/chat", jsonHeaders(ts.URL), msg, 200)
	call(t, b, ts.URL, "POST", roomPath+"/chat", jsonHeaders(ts.URL), msg, 429)
	msgs := state(a).Messages
	if len(msgs) != 1 || msgs[0].Name != "Encore" || msgs[0].Text != "🍿 Great scene!" {
		t.Fatalf("chat not shared: %+v", msgs)
	}

	changeMember(t, a, ts.URL, host.Code, guest.ID, "grant", 200)
	call(t, a, ts.URL, "POST", roomPath+"/leave", nil, nil, 200)
	if g := state(b).Members; len(g) != 1 || g[0].Host {
		t.Fatalf("shared guest was promoted: %+v", g)
	}
	call(t, a, ts.URL, "GET", file.URL, map[string]string{"Authorization": "Bearer " + host.Token}, nil, 401)
	call(t, b, ts.URL, "PUT", roomPath+"/media", h, video, 202)
	if current := state(b).Media; current == nil || current.Version != 1 {
		t.Fatal("a guest replaced the first film without approval")
	}
	call(t, b, ts.URL, "GET", file.URL, nil, nil, 200)
	call(t, b, ts.URL, "POST", roomPath+"/leave", nil, nil, 200)
	call(t, b, ts.URL, "GET", file.URL, nil, nil, 404)
	if files, err := os.ReadDir(s.tmp); err != nil || len(files) != 0 {
		t.Fatal("temporary files were not cleaned on last leave")
	}
}
func TestMalformedAndForeignRequestsDoNotMutateRoom(t *testing.T) {
	s := newSharedServer(t, 32, false)
	ts := httptest.NewServer(s)
	defer ts.Close()
	a := client(t)
	bad := jsonHeaders("https://another-host.example")
	call(t, a, ts.URL, "POST", "/api/rooms", bad, []byte(`{"name":"Director"}`), 403)
	bad = jsonHeaders(ts.URL)
	bad["Sec-Fetch-Site"] = "same-site"
	call(t, a, ts.URL, "POST", "/api/rooms", bad, []byte(`{"name":"Director"}`), 403)
	call(t, a, ts.URL, "POST", "/api/rooms", jsonHeaders(ts.URL), []byte(`{"name":"Director"} {}`), 400)
	call(t, a, ts.URL, "POST", "/api/rooms", nil, []byte(`{"name":"Director"}`), 415)
	id := admit(t, a, ts.URL, "", "Director")
	p := "/api/rooms/" + id.Code
	call(t, a, ts.URL, "POST", p+"/chat", jsonHeaders(ts.URL), []byte(`{"text":123}`), 400)
	badUpload := map[string]string{"Content-Type": "text/html", "X-File-Name": "example.mp4"}
	call(t, a, ts.URL, "PUT", p+"/media", badUpload, []byte("<script>alert(1)</script>"), 415)
	badUpload["Content-Type"] = "video/mp4"
	call(t, a, ts.URL, "PUT", p+"/media", badUpload, []byte("<script>alert(1)</script>"), 415)
	call(t, a, ts.URL, "PUT", p+"/media", badUpload, bytes.Repeat([]byte{9}, 33), 413)
	got := decode[testState](t, call(t, a, ts.URL, "GET", p+"/state", nil, nil, 200))
	if len(got.Messages) != 0 || got.Media != nil || s.mediaSlots != 0 {
		t.Fatal("invalid request changed the room or leaked room storage")
	}
}

func TestExpiredRoomAndMediaCleanup(t *testing.T) {
	s := newSharedServer(t, 1024, false)
	fake := time.Unix(1740000000, 0)
	s.now = func() time.Time { return fake }
	ts := httptest.NewServer(s)
	defer ts.Close()
	a := client(t)
	id := admit(t, a, ts.URL, "", "Director")
	p := "/api/rooms/" + id.Code
	data := []byte("\x1a\x45\xdf\xa3\x00\x00\x00\x00\x00\x00\x00\x00")
	call(t, a, ts.URL, "PUT", p+"/media", map[string]string{"Content-Type": "video/webm"}, data, 201)
	s.sweep(fake.Add(roomIdle + time.Millisecond))
	call(t, a, ts.URL, "GET", p+"/state", nil, nil, 404)
	if f, e := os.ReadDir(s.tmp); e != nil || len(f) != 0 || s.mediaSlots != 0 {
		t.Fatal("expired room retained media or a storage slot")
	}
}

func TestMediaRangeAndReplacementConcurrent(t *testing.T) {
	s := newSharedServer(t, 1024, false)
	ts := httptest.NewServer(s)
	defer ts.Close()
	a, b := client(t), client(t)
	id := admit(t, a, ts.URL, "", "Director")
	admit(t, b, ts.URL, id.Code, "Encore")
	p := "/api/rooms/" + id.Code
	h := map[string]string{"Content-Type": "video/mp4"}
	data := []byte("\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2")
	f := decode[movie](t, call(t, a, ts.URL, "PUT", p+"/media", h, data, 201))
	var group sync.WaitGroup
	for i := 0; i < 24; i++ {
		group.Add(1)
		go func() {
			defer group.Done()
			req, e := http.NewRequest("GET", ts.URL+f.URL, nil)
			if e != nil {
				t.Error(e)
				return
			}
			req.Header.Set("Range", "bytes=4-7")
			res, e := b.Do(req)
			if e != nil {
				t.Error(e)
				return
			}
			defer res.Body.Close()
			payload, e := io.ReadAll(res.Body)
			if e != nil {
				t.Error(e)
				return
			}
			if res.StatusCode != 404 && (res.StatusCode != 206 || string(payload) != "ftyp") {
				t.Errorf("range during replacement: %d %q", res.StatusCode, payload)
			}
		}()
	}
	call(t, a, ts.URL, "PUT", p+"/media", h, data, 201)
	group.Wait()
	if files, err := os.ReadDir(s.tmp); err != nil || len(files) != 1 || s.mediaSlots != 1 {
		t.Fatal("replaced media retained")
	}
}

func TestSecureCookieAndForwardedOrigin(t *testing.T) {
	s := newSharedServer(t, 1024, true)
	run := func(host, origin, forwarded string) *httptest.ResponseRecorder {
		req := httptest.NewRequest("POST", "http://"+host+"/api/rooms", strings.NewReader(`{"name":"Director"}`))
		for k, v := range jsonHeaders(origin) {
			req.Header.Set(k, v)
		}
		req.Header.Set("X-Forwarded-Host", forwarded)
		req.Header.Set("X-Forwarded-Proto", "https")
		w := httptest.NewRecorder()
		s.ServeHTTP(w, req)
		return w
	}
	if w := run("watch.example", "https://watch.example", "anything.example"); w.Code != 201 || !strings.Contains(w.Header().Get("Set-Cookie"), "; Secure") {
		t.Fatalf("secure proxy request: status=%d", w.Code)
	}
	if w := run("watch.example", "http://watch.example", "watch.example"); w.Code != 403 {
		t.Fatalf("insecure origin: %d", w.Code)
	}
	if w := run("watch.example", "https://elsewhere.example", "elsewhere.example"); w.Code != 403 {
		t.Fatalf("forwarded host trusted: %d", w.Code)
	}
}

func TestUploadCannotCommitAfterHostLeaves(t *testing.T) {
	s := newSharedServer(t, 1024, false)
	ts := httptest.NewServer(s)
	defer ts.Close()
	a, b := client(t), client(t)
	id := admit(t, a, ts.URL, "", "Director")
	admit(t, b, ts.URL, id.Code, "Encore")
	p := "/api/rooms/" + id.Code
	reader, writer := io.Pipe()
	defer writer.Close()
	responses := make(chan int, 1)
	go func() {
		req, e := http.NewRequest("PUT", ts.URL+p+"/media", reader)
		if e != nil {
			responses <- 0
			return
		}
		req.Header.Set("Content-Type", "video/mp4")
		res, e := a.Do(req)
		if e != nil {
			responses <- 0
			return
		}
		_ = res.Body.Close()
		responses <- res.StatusCode
	}()
	if _, e := writer.Write([]byte("\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2")); e != nil {
		t.Fatal(e)
	}
	deadline := time.Now().Add(time.Second)
	for {
		s.mu.Lock()
		busy := s.rooms[id.Code].busy
		s.mu.Unlock()
		if busy {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("upload did not enter the staging area")
		}
		time.Sleep(time.Millisecond)
	}
	call(t, a, ts.URL, "POST", p+"/leave", nil, nil, 200)
	_ = writer.Close()
	select {
	case got := <-responses:
		if got != 409 {
			t.Fatalf("old host upload got %d, want conflict", got)
		}
	case <-time.After(4 * time.Second):
		t.Fatal("upload did not terminate")
	}
	state := decode[testState](t, call(t, b, ts.URL, "GET", p+"/state", nil, nil, 200))
	if len(state.Members) != 1 || state.Members[0].Host || state.Media != nil {
		t.Fatal("old host upload changed the new room state")
	}
	s.mu.Lock()
	files, err := os.ReadDir(s.tmp)
	if err != nil || len(files) != 0 || s.mediaSlots != 0 {
		t.Error("abandoned upload held disk storage")
	}
	s.mu.Unlock()
}
