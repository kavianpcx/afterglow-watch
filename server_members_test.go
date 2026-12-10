package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
)

func changeMember(t *testing.T, c *http.Client, address, code, target, action string, status int) {
	t.Helper()
	call(t, c, address, "POST", "/api/rooms/"+code+"/member", jsonHeaders(address),
		[]byte(fmt.Sprintf(`{"memberId":%q,"action":%q}`, target, action)), status)
}

func TestSharedMemberPermissions(t *testing.T) {
	s := newSharedServer(t, 2048, false)
	ts := httptest.NewServer(s)
	defer ts.Close()
	host, guest, outsider := client(t), client(t), client(t)
	c := admit(t, host, ts.URL, "", "Host")
	g := admit(t, guest, ts.URL, c.Code, "Guest")
	other := admit(t, outsider, ts.URL, "", "Other Host")
	p := "/api/rooms/" + c.Code
	h := map[string]string{"Content-Type": "video/mp4"}
	if g.CanAddMedia || !c.CanAddMedia {
		t.Fatal("invalid default Shared media permissions")
	}
	changeMember(t, guest, ts.URL, c.Code, g.ID, "grant", 403)
	changeMember(t, outsider, ts.URL, c.Code, g.ID, "grant", 401)
	changeMember(t, host, ts.URL, c.Code, other.ID, "kick", 404)
	changeMember(t, host, ts.URL, c.Code, c.ID, "revoke", 404)
	call(t, guest, ts.URL, "PUT", p+"/media", h, queueTestMP4, 403)
	changeMember(t, host, ts.URL, c.Code, g.ID, "grant", 200)
	m := decode[movie](t, call(t, guest, ts.URL, "PUT", p+"/media", h, queueTestMP4, 201))
	sub := []byte(fmt.Sprintf(`{"version":%d,"title":"Test","type":"vtt","text":"WEBVTT\n\n00:00:00.500 --> 00:00:03.200\nHello"}`, m.Version))
	call(t, guest, ts.URL, "POST", p+"/subtitles", jsonHeaders(ts.URL), sub, 201)
	changeMember(t, host, ts.URL, c.Code, g.ID, "revoke", 200)
	call(t, guest, ts.URL, "POST", p+"/subtitles", jsonHeaders(ts.URL), sub, 403)
	call(t, guest, ts.URL, "PUT", p+"/media", h, queueTestMP4, 403)
	call(t, guest, ts.URL, "GET", m.URL, map[string]string{"Range": "bytes=0-5"}, nil, 206)
	changeMember(t, host, ts.URL, c.Code, g.ID, "kick", 200)
	call(t, guest, ts.URL, "GET", p+"/state", nil, nil, 401)
	call(t, guest, ts.URL, "GET", m.URL, nil, nil, 401)
	call(t, host, ts.URL, "GET", m.URL, nil, nil, 200)
	if again := admit(t, guest, ts.URL, c.Code, "Guest"); again.ID == g.ID || again.CanAddMedia {
		t.Fatal("kicked session or permission survived rejoin")
	}
}
