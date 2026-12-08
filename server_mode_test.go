package main

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestSharedModeRoomIsolation(t *testing.T) {
	s := newServer(t.TempDir(), 1024, false)
	if err := s.switchMode(modeShared); err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(s)
	defer ts.Close()
	a, b, guest := client(t), client(t), client(t)
	cfg := decode[struct {
		Mode   roomMode `json:"roomMode"`
		Direct bool     `json:"directRoom"`
	}](t, call(t, a, ts.URL, "GET", "/api/config", nil, nil, 200))
	if cfg.Mode != modeShared || cfg.Direct {
		t.Fatalf("shared has incorrect discovery: %+v", cfg)
	}
	rejected := call(t, a, ts.URL, "POST", "/api/connect", jsonHeaders(ts.URL), []byte(`{"name":"Director"}`), 409)
	if !strings.Contains(string(rejected.body), "Create a room or join with its code") {
		t.Fatalf("unclear mode conflict: %s", rejected.body)
	}
	ra := admit(t, a, ts.URL, "", "Director A")
	rb := admit(t, b, ts.URL, "", "Director B")
	if ra.Code == rb.Code || ra.DefaultRoom || rb.DefaultRoom {
		t.Fatal("shared rooms were not separately coded")
	}
	admit(t, guest, ts.URL, ra.Code, "Viewer")
	ap, bp := "/api/rooms/"+ra.Code, "/api/rooms/"+rb.Code
	video := []byte("\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2")
	meta := decode[movie](t, call(t, a, ts.URL, "PUT", ap+"/media", map[string]string{"Content-Type": "video/mp4"}, video, 201))
	call(t, guest, ts.URL, "GET", meta.URL, nil, nil, 200)
	call(t, b, ts.URL, "GET", meta.URL, nil, nil, 401)
	call(t, a, ts.URL, "POST", ap+"/chat", jsonHeaders(ts.URL), []byte(`{"text":"private within A"}`), 200)
	view := decode[testState](t, call(t, b, ts.URL, "GET", bp+"/state", nil, nil, 200))
	if len(view.Members) != 1 || len(view.Messages) != 0 || view.Media != nil {
		t.Fatal("members, chat, or movie leaked to the second room")
	}
	var console bytes.Buffer
	s.runConsole(strings.NewReader("more\n1\n"), &console, "http://127.0.0.1:8080/")
	if s.activeMode() != modeShared || !strings.Contains(console.String(), "rooms are still active") {
		t.Fatal("menu disrupted a live room")
	}
	call(t, a, ts.URL, "POST", ap+"/leave", nil, nil, 200)
	call(t, guest, ts.URL, "POST", ap+"/leave", nil, nil, 200)
	call(t, b, ts.URL, "POST", bp+"/leave", nil, nil, 200)
	if err := s.switchMode(modeDirect); err != nil {
		t.Fatal(err)
	}
	d := directTest(t, a, ts.URL, "Director", 201)
	if !d.DefaultRoom || d.Code == ra.Code || d.Code == rb.Code {
		t.Fatal("direct did not allocate an independent room after switching")
	}
}

func TestRoomMenuKeepsAdvertisedAddressAndRejectsBadMode(t *testing.T) {
	s := newServer(t.TempDir(), 1024, false)
	if _, err := parseRoomMode("public"); err == nil {
		t.Fatal("arbitrary mode accepted")
	}
	const address = "https://watch.example/"
	var out bytes.Buffer
	s.runConsole(strings.NewReader("2\nmore\ninvalid\n0\nshow\nmore\n2\nshow\n"), &out, address)
	result := out.String()
	if s.activeMode() != modeShared {
		t.Fatal("operator could not enter shared mode")
	}
	for _, want := range []string{"1  Direct:", "2  Shared:", "Room mode unchanged.", "Enter 1, 2, or 0.", "Room mode set to shared", "ROOM MODE: shared"} {
		if !strings.Contains(result, want) {
			t.Errorf("menu omitted %q: %s", want, result)
		}
	}
	for _, line := range strings.Split(result, "\n") {
		if strings.HasPrefix(line, "CONNECT URL:") && line != "CONNECT URL: "+address {
			t.Errorf("mode changed the address: %s", line)
		}
	}
	s.public, _ = publicOrigin(address)
	s.secure = true
	for _, entry := range []struct{ host, want string }{
		{"watch.example", address}, {"other.host", ""},
	} {
		w := httptest.NewRecorder()
		s.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "https://"+entry.host+"/api/config", nil))
		cfg := decode[struct {
			ServerURL string `json:"serverURL"`
		}](t, testResponse{w.Header(), w.Body.Bytes()})
		if cfg.ServerURL != entry.want {
			t.Errorf("host %s got canonical URL %q; want %q", entry.host, cfg.ServerURL, entry.want)
		}
	}
}
