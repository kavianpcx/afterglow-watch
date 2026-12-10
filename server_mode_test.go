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

func TestDirectRejectsManualAdmissionAndKeepsActivePlayback(t *testing.T) {
	s := newServer(t.TempDir(), 1024, false)
	ts := httptest.NewServer(s)
	defer ts.Close()
	host, guest, outsider := client(t), client(t), client(t)
	direct := directTest(t, host, ts.URL, "Director", 201)
	directTest(t, guest, ts.URL, "Viewer", 200)
	p := "/api/rooms/" + direct.Code
	payload := []byte("\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2")
	m := decode[movie](t, call(t, host, ts.URL, "PUT", p+"/media", map[string]string{"Content-Type": "video/mp4"}, payload, 201))
	call(t, guest, ts.URL, "POST", p+"/control", jsonHeaders(ts.URL), []byte(`{"action":"play","position":11,"version":1}`), 200)
	state := func() testState {
		return decode[testState](t, call(t, guest, ts.URL, "GET", p+"/state", nil, nil, 200))
	}
	before := state()
	if !before.Playback.Playing || before.Playback.Position != 11 {
		t.Fatal("could not establish active Direct playback")
	}
	// The second path uses the real internal room ID, not a malformed code.
	// Even an existing member cannot use that route as a manual invitation.
	for _, actor := range []*http.Client{host, outsider} {
		for _, path := range []string{"/api/rooms", p + "/join"} {
			body := call(t, actor, ts.URL, "POST", path, jsonHeaders(ts.URL), []byte(`{"name":"Manual entry"}`), 409).body
			if !strings.Contains(string(body), "Connect using the server URL") {
				t.Fatalf("misleading Direct admission error: %s", body)
			}
		}
	}
	var menu bytes.Buffer
	s.runConsole(strings.NewReader("more\n2\n"), &menu, ts.URL+"/")
	if !strings.Contains(menu.String(), "rooms are still active") || s.activeMode() != modeDirect {
		t.Fatalf("interactive mode interrupted a Direct room: %s", menu.String())
	}
	after := state()
	if after.Playback != before.Playback || after.Media == nil || after.Media.Version != m.Version || len(after.Members) != 2 {
		t.Fatalf("rejected admission or switching changed live room: before=%+v after=%+v", before, after)
	}
	if part := call(t, guest, ts.URL, "GET", m.URL, map[string]string{"Range": "bytes=4-7"}, nil, 206); string(part.body) != "ftyp" {
		t.Fatal("active video range changed after rejected operations")
	}
	call(t, host, ts.URL, "POST", p+"/leave", nil, nil, 200)
	call(t, guest, ts.URL, "POST", p+"/leave", nil, nil, 200)
	if err := s.switchMode(modeShared); err != nil {
		t.Fatal(err)
	}
	// A stale internal ID or a former Shared invite never joins a new room.
	call(t, outsider, ts.URL, "POST", p+"/join", jsonHeaders(ts.URL), []byte(`{"name":"Expired Direct"}`), 404)
	shared := admit(t, host, ts.URL, "", "New screening")
	admit(t, guest, ts.URL, shared.Code, "Shared viewer")
	q := "/api/rooms/" + shared.Code
	call(t, host, ts.URL, "POST", q+"/leave", nil, nil, 200)
	call(t, guest, ts.URL, "POST", q+"/leave", nil, nil, 200)
	if err := s.switchMode(modeDirect); err != nil {
		t.Fatal(err)
	}
	call(t, outsider, ts.URL, "POST", q+"/join", jsonHeaders(ts.URL), []byte(`{"name":"Old Shared code"}`), 409)
	if err := s.switchMode(modeShared); err != nil {
		t.Fatal(err)
	}
	call(t, outsider, ts.URL, "POST", q+"/join", jsonHeaders(ts.URL), []byte(`{"name":"Old Shared code"}`), 404)
}

func TestDirectViewerMayUploadFirstVideo(t *testing.T) {
	payload := []byte("\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2")
	for _, mode := range []roomMode{modeDirect, modeShared} {
		t.Run(string(mode), func(t *testing.T) {
			s := newServer(t.TempDir(), 1024, false)
			if err := s.switchMode(mode); err != nil {
				t.Fatal(err)
			}
			ts := httptest.NewServer(s)
			defer ts.Close()
			host, guest := client(t), client(t)
			var room identity
			if mode == modeDirect {
				room = directTest(t, host, ts.URL, "Host", 201)
				directTest(t, guest, ts.URL, "Viewer", 200)
			} else {
				room = admit(t, host, ts.URL, "", "Host")
				admit(t, guest, ts.URL, room.Code, "Viewer")
			}
			route := "/api/rooms/" + room.Code
			hdr := map[string]string{"Content-Type": "video/mp4"}
			if mode == modeDirect {
				video := decode[movie](t, call(t, guest, ts.URL, "PUT", route+"/media", hdr, payload, 201))
				call(t, host, ts.URL, "GET", video.URL, nil, nil, 200)
				call(t, host, ts.URL, "PUT", route+"/media", hdr, payload, 202)
			} else {
				call(t, guest, ts.URL, "PUT", route+"/media", hdr, payload, 403)
				call(t, host, ts.URL, "PUT", route+"/media", hdr, payload, 201)
			}
		})
	}
}

func TestDirectRejoinKeepsFirstUploadAccess(t *testing.T) {
	s := newServer(t.TempDir(), 1024, false)
	ts := httptest.NewServer(s)
	defer ts.Close()
	first, other := client(t), client(t)
	d := directTest(t, first, ts.URL, "First", 201)
	directTest(t, other, ts.URL, "Other", 200)
	path := "/api/rooms/" + d.Code
	for range 3 {
		call(t, first, ts.URL, "POST", path+"/leave", nil, nil, 200)
		rejoined := directTest(t, first, ts.URL, "First", 200)
		if rejoined.Code != d.Code || rejoined.Host {
			t.Fatal("expected to rejoin the existing Direct room as a non-host")
		}
		state := decode[struct{ MediaPermissions mediaPermissions }](t, call(t, first, ts.URL, "GET", path+"/state", nil, nil, 200))
		if !state.MediaPermissions.Offer {
			t.Fatal("Direct viewer lost permission to add a video after rejoining")
		}
	}
	payload := []byte("\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2")
	hdr := map[string]string{"Content-Type": "video/mp4"}
	call(t, first, ts.URL, "PUT", path+"/media", hdr, payload, 201)
	call(t, other, ts.URL, "PUT", path+"/media", hdr, payload, 202)
}

func TestSharedDoesNotAssignHostToGuestsWhenCreatorLeaves(t *testing.T) {
	s := newServer(t.TempDir(), 1024, false)
	if err := s.switchMode(modeShared); err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(s)
	defer ts.Close()
	creator, guest := client(t), client(t)
	room := admit(t, creator, ts.URL, "", "Creator")
	joined := admit(t, guest, ts.URL, room.Code, "Guest")
	if !room.Host || joined.Host {
		t.Fatal("only the creator should become Host")
	}
	path := "/api/rooms/" + room.Code
	call(t, creator, ts.URL, "POST", path+"/leave", nil, nil, 200)
	state := decode[testState](t, call(t, guest, ts.URL, "GET", path+"/state", nil, nil, 200))
	if len(state.Members) != 1 || state.Members[0].Host {
		t.Fatal("the guest was promoted when the Shared creator left")
	}
	// A display name is not an identity credential.
	if admit(t, creator, ts.URL, room.Code, "Creator").Host {
		t.Fatal("joining by name and code must not grant the Host role")
	}
	payload := []byte("\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2")
	call(t, guest, ts.URL, "PUT", path+"/media", map[string]string{"Content-Type": "video/mp4"}, payload, 403)
}
