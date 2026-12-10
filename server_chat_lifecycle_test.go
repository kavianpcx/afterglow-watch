package main

import (
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

func TestChatClearedAfterLastLeave(t *testing.T) {
	for _, mode := range []roomMode{modeDirect, modeShared} {
		t.Run(string(mode), func(t *testing.T) {
			s := newServer(t.TempDir(), 1024, false)
			if err := s.switchMode(mode); err != nil {
				t.Fatal(err)
			}
			ts := httptest.NewServer(s)
			defer ts.Close()
			host, guest := client(t), client(t)
			open := func() identity {
				if mode == modeDirect {
					return directTest(t, host, ts.URL, "Host", 201)
				}
				return admit(t, host, ts.URL, "", "Host")
			}
			first := open()
			if mode == modeDirect {
				directTest(t, guest, ts.URL, "Guest", 200)
			} else {
				admit(t, guest, ts.URL, first.Code, "Guest")
			}
			path := "/api/rooms/" + first.Code
			call(t, host, ts.URL, "POST", path+"/chat", jsonHeaders(ts.URL), []byte(`{"text":"temporary room chat"}`), 200)
			call(t, host, ts.URL, "POST", path+"/leave", nil, nil, 200)
			active := decode[testState](t, call(t, guest, ts.URL, "GET", path+"/state", nil, nil, 200))
			if len(active.Messages) != 1 {
				t.Fatal("chat was lost while a member remained")
			}
			call(t, guest, ts.URL, "POST", path+"/leave", nil, nil, 200)
			call(t, guest, ts.URL, "GET", path+"/state", nil, nil, 404)
			next := open()
			state := decode[testState](t, call(t, host, ts.URL, "GET", "/api/rooms/"+next.Code+"/state", nil, nil, 200))
			if next.Code == first.Code || len(state.Messages) != 0 {
				t.Fatal("the new room inherited chat")
			}
		})
	}
}

func TestChatExpiresOnlyWhenRoomStopsCheckingIn(t *testing.T) {
	s := newServer(t.TempDir(), 1024, false)
	var clock atomic.Int64
	clock.Store(time.Now().UnixNano())
	s.now = func() time.Time { return time.Unix(0, clock.Load()) }
	ts := httptest.NewServer(s)
	defer ts.Close()
	host := client(t)
	first := directTest(t, host, ts.URL, "Host", 201)
	path := "/api/rooms/" + first.Code
	call(t, host, ts.URL, "POST", path+"/chat", jsonHeaders(ts.URL), []byte(`{"text":"temporary room chat"}`), 200)
	for range 2 {
		clock.Add(int64(roomIdle / 2))
		state := decode[testState](t, call(t, host, ts.URL, "GET", path+"/state", nil, nil, 200))
		if len(state.Messages) != 1 {
			t.Fatal("a checking-in room lost its chat")
		}
	}
	clock.Add(int64(roomIdle + time.Second))
	next := directTest(t, host, ts.URL, "Host", 201)
	state := decode[testState](t, call(t, host, ts.URL, "GET", "/api/rooms/"+next.Code+"/state", nil, nil, 200))
	if next.Code == first.Code || len(state.Messages) != 0 {
		t.Fatal("returned to a lapsed room or its chat")
	}
}
