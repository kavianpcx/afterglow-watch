package main

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"strings"
)

type roomMode string

const (
	modeDirect roomMode = "direct"
	modeShared roomMode = "shared"
)

func parseRoomMode(value string) (roomMode, error) {
	switch roomMode(value) {
	case modeDirect, modeShared:
		return roomMode(value), nil
	default:
		return "", errors.New("--room-mode must be direct or shared")
	}
}

func (s *watchServer) activeMode() roomMode {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.roomMode
}

func (s *watchServer) switchMode(mode roomMode) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if mode == s.roomMode {
		return nil
	}
	s.expireLocked(s.now())
	if len(s.rooms) != 0 {
		return errors.New("rooms are still active; ask viewers to leave or wait for rooms to expire")
	}
	s.roomMode = mode
	s.defaultCode = ""
	return nil
}

// Status never changes the listener or derives URLs from terminal input.
func (s *watchServer) printRoomStatus(out io.Writer, connectURL string) {
	if connectURL != "" {
		fmt.Fprintf(out, "CONNECT URL: %s\n", connectURL)
	} else {
		fmt.Fprintln(out, "CONNECT URL unavailable; configure --public-url.")
	}
	fmt.Fprintf(out, "ROOM MODE: %s\n", s.activeMode())
}

func (s *watchServer) runConsole(in io.Reader, out io.Writer, connectURL string) {
	fmt.Fprintln(out, "Type more for room settings, show for status, or Ctrl+C to stop.")
	scanner := bufio.NewScanner(in)
	scanner.Buffer(make([]byte, 256), 8192)
	open := false
	for scanner.Scan() {
		cmd := strings.ToLower(strings.TrimSpace(scanner.Text()))
		switch {
		case cmd == "more":
			open = true
			s.printRoomStatus(out, connectURL)
			fmt.Fprintln(out, "1  Direct: open the server's one room from its address")
			fmt.Fprintln(out, "2  Shared: create and join separate coded rooms")
			fmt.Fprintln(out, "0  Cancel")
		case cmd == "show":
			s.printRoomStatus(out, connectURL)
		case open && cmd == "0":
			open = false
			fmt.Fprintln(out, "Room mode unchanged.")
		case open && (cmd == "1" || cmd == "2"):
			mode := modeDirect
			if cmd == "2" {
				mode = modeShared
			}
			if err := s.switchMode(mode); err != nil {
				fmt.Fprintf(out, "Room mode unchanged: %v.\n", err)
			} else {
				fmt.Fprintf(out, "Room mode set to %s for this process. Use --room-mode %s to keep it on restart.\n", mode, mode)
			}
			open = false
			s.printRoomStatus(out, connectURL)
		case cmd != "" && open:
			fmt.Fprintln(out, "Enter 1, 2, or 0.")
		case cmd != "":
			fmt.Fprintln(out, "Type more or show. Use Ctrl+C to stop.")
		}
	}
}
