package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func TestSharedSubtitleRoomAndVersionIsolation(t *testing.T) {
	s := newServer(t.TempDir(), 1<<20, false)
	if err := s.switchMode(modeShared); err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(s)
	defer ts.Close()
	host, friend, other := client(t), client(t), client(t)
	c := admit(t, host, ts.URL, "", "Host")
	viewer := admit(t, friend, ts.URL, c.Code, "Friend")
	changeMember(t, host, ts.URL, c.Code, viewer.ID, "grant", 200)
	second := admit(t, other, ts.URL, "", "Other room")
	room, otherRoom := "/api/rooms/"+c.Code, "/api/rooms/"+second.Code
	headers := jsonHeaders(ts.URL)
	vtt := "WEBVTT\r\n\r\n00:00:00.500 --> 00:00:03.200\r\nسلام دوستان"
	payload := func(ver uint64, text string) []byte {
		b, err := json.Marshal(map[string]any{"version": ver, "title": "Persian", "language": "fa-IR", "type": "vtt", "text": text})
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	call(t, friend, ts.URL, "POST", room+"/subtitles", headers, payload(1, vtt), 409)
	video := []byte("\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2")
	put := func(want int) movie {
		return decode[movie](t, call(t, host, ts.URL, "PUT", room+"/media", map[string]string{"Content-Type": "video/mp4"}, video, want))
	}
	first := put(201)
	call(t, other, ts.URL, "GET", room+"/subtitles", nil, nil, 401)
	call(t, other, ts.URL, "POST", room+"/subtitles", headers, payload(first.Version, vtt), 401)
	call(t, friend, ts.URL, "POST", room+"/subtitles", map[string]string{"Content-Type": "application/json", "Origin": "https://not-afterglow.example"}, payload(first.Version, vtt), 403)
	call(t, friend, ts.URL, "POST", room+"/subtitles", headers, payload(0, vtt), 409)
	call(t, friend, ts.URL, "POST", room+"/subtitles", headers, payload(first.Version, strings.Repeat("x", maxCaptionBytes+1)), 413)
	call(t, friend, ts.URL, "POST", room+"/subtitles", headers, payload(first.Version, "WEBVTT\n\nNo actual cues"), 422)
	caption := decode[subtitleInfo](t, call(t, friend, ts.URL, "POST", room+"/subtitles", headers, payload(first.Version, vtt), 201))
	if caption.Language != "fa-IR" || caption.ID != 1 {
		t.Fatalf("unexpected subtitle: %+v", caption)
	}
	list := call(t, host, ts.URL, "GET", room+"/subtitles", nil, nil, 200)
	if strings.Contains(string(list.body), "سلام") || !strings.Contains(string(list.body), "Persian") {
		t.Fatalf("listing must have metadata only: %s", list.body)
	}
	route := fmt.Sprintf("%s/subtitles?id=1&version=%d", room, first.Version)
	fetched := decode[sharedSubtitle](t, call(t, host, ts.URL, "GET", route, nil, nil, 200))
	if fetched.Text != strings.ReplaceAll(vtt, "\r\n", "\n") {
		t.Fatalf("shared track did not preserve cue text: %q", fetched.Text)
	}
	if isolated := call(t, other, ts.URL, "GET", otherRoom+"/subtitles", nil, nil, 200); strings.Contains(string(isolated.body), "Persian") {
		t.Fatal("track leaked into the second room")
	}
	call(t, host, ts.URL, "GET", room+"/subtitles?id=1", nil, nil, 400)
	for range maxRoomTracks - 1 {
		call(t, friend, ts.URL, "POST", room+"/subtitles", headers, payload(first.Version, vtt), 201)
	}
	call(t, friend, ts.URL, "POST", room+"/subtitles", headers, payload(first.Version, vtt), 409)
	next := put(201)
	if next.Version == first.Version {
		t.Fatal("media version did not advance")
	}
	call(t, host, ts.URL, "GET", route, nil, nil, 409)
	call(t, friend, ts.URL, "POST", room+"/subtitles", headers, payload(first.Version, vtt), 409)
	if empty := call(t, host, ts.URL, "GET", room+"/subtitles", nil, nil, 200); !strings.Contains(string(empty.body), "\"tracks\":[]") {
		t.Fatalf("new film kept previous tracks: %s", empty.body)
	}
}

func TestSubtitleLinkUsesApprovedServerSourceAndKeepsURLPrivate(t *testing.T) {
	s := newServer(t.TempDir(), 1<<20, false)
	ts := httptest.NewServer(s)
	defer ts.Close()
	host, guest := client(t), client(t)
	c := directTest(t, host, ts.URL, "Host", 201)
	directTest(t, guest, ts.URL, "Guest", 200)
	room := "/api/rooms/" + c.Code
	h := jsonHeaders(ts.URL)
	v := decode[movie](t, call(t, host, ts.URL, "PUT", room+"/media", map[string]string{"Content-Type": "video/mp4"}, queueTestMP4, 201))
	link := func(link string, expect int) testResponse {
		b, _ := json.Marshal(map[string]any{"version": v.Version, "url": link})
		return call(t, guest, ts.URL, "POST", room+"/subtitles", h, b, expect)
	}
	link("https://media.example.test/subtitle.srt", 403)
	s.sourceHosts = map[string]bool{"media.example.test": true}
	fetches := 0
	s.fetchSource = func(_ context.Context, u *url.URL) (*http.Response, error) {
		fetches++
		result := &http.Response{StatusCode: 200, Header: make(http.Header)}
		var body string
		switch u.Path {
		case "/subtitle.srt":
			result.Header.Set("Content-Type", "application/x-subrip")
			body = "1\n00:00:00,000 --> 00:00:15,000\nLinked caption"
		case "/subtitle.vtt":
			result.Header.Set("Content-Type", "text/vtt")
			body = "WEBVTT\n\n00:00.000 --> 00:05.000\nVTT caption"
		case "/redirect":
			result.StatusCode = 302
			result.Header.Set("Location", "https://not-approved.example.test/")
		case "/html":
			result.Header.Set("Content-Type", "text/html")
			body = "<html>Not a caption</html>"
		case "/big.srt":
			result.ContentLength = -1
			body = strings.Repeat("x", maxCaptionBytes+1)
		default:
			return nil, fmt.Errorf("unexpected fetch: %s", u.Path)
		}
		result.Body = io.NopCloser(strings.NewReader(body))
		return result, nil
	}
	link("http://media.example.test/subtitle.srt", 400)
	link("https://not-approved.example.test/subtitle.srt", 400)
	if fetches != 0 {
		t.Fatal("blocked links reached the HTTP fetcher")
	}
	caption := decode[subtitleInfo](t, link("https://media.example.test/subtitle.srt?secret=synthetic", 201))
	if caption.Type != "srt" {
		t.Fatalf("wrong inferred type: %+v", caption)
	}
	link("https://media.example.test/subtitle.vtt", 201)
	link("https://media.example.test/redirect", 502)
	link("https://media.example.test/html", 415)
	link("https://media.example.test/big.srt", 413)
	track := call(t, host, ts.URL, "GET", fmt.Sprintf("%s/subtitles?id=%d&version=%d", room, caption.ID, v.Version), nil, nil, 200)
	if strings.Contains(string(track.body), "secret") || strings.Contains(string(track.body), "media.example.test") ||
		decode[sharedSubtitle](t, track).Text != "1\n00:00:00,000 --> 00:00:15,000\nLinked caption" {
		t.Fatalf("track did not preserve the text independently of source identity: %s", track.body)
	}
}
