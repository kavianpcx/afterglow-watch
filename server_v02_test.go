package main

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func directTest(t *testing.T, c *http.Client, address, name string, status int) identity {
	t.Helper()
	return decode[identity](t, call(t, c, address, "POST", "/api/connect", jsonHeaders(address), []byte(fmt.Sprintf(`{"name":%q}`, name)), status))
}
func TestDirectRoomNoCodeAndSessionResume(t *testing.T) {
	s := newServer(t.TempDir(), 1024, false)
	ts := httptest.NewServer(s)
	defer ts.Close()
	a, b, independent := client(t), client(t), client(t)
	host := directTest(t, a, ts.URL, "Director", 201)
	guest := directTest(t, b, ts.URL, "Encore", 200)
	if !host.DefaultRoom || !guest.DefaultRoom || !host.Host || guest.Host || host.Code != guest.Code || host.ID == guest.ID {
		t.Fatal("address-only users were not admitted to the same room as distinct members")
	}
	returning := directTest(t, b, ts.URL, "Encore", 200)
	if returning.ID != guest.ID || returning.Token != guest.Token {
		t.Fatal("direct reconnect consumed a second seat")
	}
	route := "/api/rooms/" + host.Code
	state := decode[testState](t, call(t, b, ts.URL, "GET", route+"/state", nil, nil, 200))
	if len(state.Members) != 2 {
		t.Fatalf("want two members, got %d", len(state.Members))
	}
	call(t, independent, ts.URL, "POST", route+"/join", jsonHeaders(ts.URL), []byte(`{"name":"External"}`), 404)
	if anon := directTest(t, independent, ts.URL, "", 200); anon.Name != "Viewer 1" {
		t.Fatalf("blank nick failed: %s", anon.Name)
	}
	other := admit(t, independent, ts.URL, "", "Isolated")
	if host.Code == other.Code {
		t.Fatal("legacy room was not isolated")
	}
	call(t, b, ts.URL, "POST", route+"/leave", nil, nil, 200)
	if fresh := directTest(t, b, ts.URL, "Encore", 200); fresh.ID == guest.ID {
		t.Fatal("leave left a resumable direct cookie")
	}
	cfg := decode[struct {
		Direct bool     `json:"directRoom"`
		Max    int64    `json:"maxUploadBytes"`
		Ext    []string `json:"extensions"`
		Ver    string   `json:"version"`
	}](t, call(t, a, ts.URL, "GET", "/api/config", nil, nil, 200))
	if !cfg.Direct || cfg.Max != 1024 || len(cfg.Ext) != 2 || cfg.Ver != version {
		t.Fatalf("invalid public config: %+v", cfg)
	}
}
func TestAdvertisedURLValidationAndRemoteAdmission(t *testing.T) {
	for _, raw := range []string{"http://127.0.0.1:8080", "http://192.168.10.2:3030", "http://[fd00::1]:8080/", "https://watch.example/"} {
		if u, err := publicOrigin(raw); err != nil || u.Path != "/" {
			t.Errorf("rejected advertised URL %s: %v", raw, err)
		}
	}
	for _, raw := range []string{"http://watch.example", "http://0.0.0.0:8080", "https://user:pass@watch.example", "https://watch.example/path", "https://watch.example/?", "https://watch.example/#room", "https://watch.example:70000", "https://watch.example:", "http://[fe80::a%25en0]", "https://[::]"} {
		if _, err := publicOrigin(raw); err == nil {
			t.Errorf("accepted invalid advertised URL %s", raw)
		}
	}
	s := newServer(t.TempDir(), 1024, false)
	run := func(host, origin, remote string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", "http://"+host+"/api/connect", strings.NewReader(`{"name":"Person"}`))
		r.RemoteAddr = remote
		for k, v := range jsonHeaders(origin) {
			r.Header.Set(k, v)
		}
		w := httptest.NewRecorder()
		s.ServeHTTP(w, r)
		return w
	}
	if w := run("localhost:8080", "http://localhost:8080", "192.168.1.7:17000"); w.Code != 403 {
		t.Fatalf("remote request spoofed localhost Host: %d", w.Code)
	}
	if w := run("invalid.local:8080", "http://invalid.local:8080", "127.0.0.1:17000"); w.Code != 403 {
		t.Fatalf("unexpected host was accepted: %d", w.Code)
	}
	s.public, _ = publicOrigin("https://watch.example:8443")
	s.secure = true
	const host = "watch.example:8443"
	w := run(host, "https://"+host, "192.168.1.7:17000")
	if w.Code != 201 || !strings.Contains(w.Body.String(), `"serverURL":"https://watch.example:8443/"`) {
		t.Fatalf("HTTPS endpoint did not mark its canonical URL: %d %s", w.Code, w.Body.String())
	}
	for _, c := range w.Result().Cookies() {
		if !c.Secure || !c.HttpOnly {
			t.Error("insecure cookie on HTTPS origin")
		}
	}
	if alt := run("else.example", "https://else.example", "192.168.1.7:17000"); alt.Code != 403 {
		t.Errorf("noncanonical remote host: %d", alt.Code)
	}
}

func TestBoundedConversionWriter(t *testing.T) {
	var sink bytes.Buffer
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	w := &boundedMovieWriter{writer: &sink, remaining: 8, cancel: cancel}
	if n, err := w.Write([]byte("exactly!")); n != 8 || err != nil {
		t.Fatalf("exact size failed: %d %v", n, err)
	}
	if _, err := w.Write([]byte("over")); err != errOutputSize || !w.overflow || !bytes.Equal(sink.Bytes(), []byte("exactly!")) || ctx.Err() == nil {
		t.Fatal("overflow was not rejected before touching disk")
	}
}

func TestOfflineConversionAndSeekableMedia(t *testing.T) {
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("optional FFmpeg not installed")
	}
	ffprobe, err := exec.LookPath("ffprobe")
	if err != nil {
		t.Skip("optional FFprobe not installed")
	}
	const limit = 2 << 20
	s := newServer(t.TempDir(), limit, false)
	s.ffmpeg = ffmpeg
	ts := httptest.NewServer(s)
	defer ts.Close()
	a, b := client(t), client(t)
	a.Timeout = 20 * time.Second
	id := directTest(t, a, ts.URL, "Director", 201)
	directTest(t, b, ts.URL, "Encore", 200)
	route := "/api/rooms/" + id.Code
	var version uint64
	for _, tc := range []struct {
		ext   string
		extra []string
	}{
		{"mkv", []string{"-c:v", "mpeg4"}},
		{"mov", []string{"-c:v", "mpeg4"}},
		{"avi", []string{"-c:v", "mpeg4"}},
		{"ts", []string{"-c:v", "mpeg2video"}},
		{"mp4", []string{"-c:v", "mpeg4"}},
	} {
		t.Run(tc.ext, func(t *testing.T) {
			// Color bars and a sine tone generated locally; no external media.
			input := filepath.Join(t.TempDir(), "synthetic."+tc.ext)
			args := []string{"-nostdin", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=s=128x72:r=25:d=1", "-f", "lavfi", "-i", "sine=frequency=500:duration=1", "-shortest", "-c:a", "mp2"}
			args = append(args, tc.extra...)
			if tc.ext == "mp4" || tc.ext == "mov" {
				args[14] = "aac"
			}
			args = append(args, input)
			if out, err := exec.Command(ffmpeg, args...).CombinedOutput(); err != nil {
				t.Fatalf("make synthetic input: %v %s", err, out)
			}
			data, err := os.ReadFile(input)
			if err != nil {
				t.Fatal(err)
			}
			h := map[string]string{"Content-Type": "application/octet-stream", "X-File-Name": "synthetic." + tc.ext}
			if tc.ext == "mp4" {
				h["X-Normalize"] = "true"
			}
			got := decode[movie](t, call(t, a, ts.URL, "PUT", route+"/media", h, data, 201))
			version++
			if got.Version != version {
				t.Fatalf("unexpected converted media version: %d", got.Version)
			}
			stream := call(t, b, ts.URL, "GET", got.URL, nil, nil, 200)
			if stream.headers.Get("Content-Type") != "video/mp4" || len(stream.body) > limit || len(stream.body) < 12 {
				t.Fatal("invalid converted response")
			}
			partial := call(t, b, ts.URL, "GET", got.URL, map[string]string{"Range": "bytes=4-7"}, nil, 206)
			if string(partial.body) != "ftyp" {
				t.Fatal("MP4 header range unavailable")
			}
			video := filepath.Join(t.TempDir(), "room.mp4")
			if err := os.WriteFile(video, stream.body, 0600); err != nil {
				t.Fatal(err)
			}
			out, e := exec.Command(ffprobe, "-v", "error", "-show_entries", "stream=codec_name", "-of", "csv=p=0", video).CombinedOutput()
			if e != nil || !strings.Contains(string(out), "h264") || !strings.Contains(string(out), "aac") {
				t.Fatalf("expected H.264 and AAC: %v %s", e, out)
			}
			out, e = exec.Command(ffmpeg, "-v", "error", "-ss", "0.5", "-i", video, "-map", "0:v:0", "-frames:v", "1", "-f", "framemd5", "-").CombinedOutput()
			if e != nil || !bytes.Contains(out, []byte("0,")) {
				t.Fatalf("seek/decode failed: %v %s", e, out)
			}
		})
	}
	var linked atomic.Int32
	disallowed := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { linked.Add(1) }))
	defer disallowed.Close()
	playlist := []byte("#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXTINF:5,\n" + disallowed.URL + "/test.ts\n#EXT-X-ENDLIST\n")
	call(t, a, ts.URL, "PUT", route+"/media", map[string]string{"Content-Type": "application/octet-stream", "X-File-Name": "a.m3u8"}, playlist, 415)
	call(t, a, ts.URL, "PUT", route+"/media", map[string]string{"Content-Type": "application/octet-stream", "X-File-Name": "disguised.mkv"}, playlist, 422)
	if linked.Load() != 0 {
		t.Fatal("conversion tried to fetch a playlist resource")
	}
	call(t, b, ts.URL, "POST", route+"/leave", nil, nil, 200)
	call(t, a, ts.URL, "POST", route+"/leave", nil, nil, 200)
	s.mu.Lock()
	defer s.mu.Unlock()
	if files, err := os.ReadDir(s.tmp); err != nil || len(files) != 0 || s.mediaSlots != 0 {
		t.Fatal("conversion left temporary files or reservations")
	}
}
