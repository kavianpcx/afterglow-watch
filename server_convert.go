package main

import (
	"bytes"
	"context"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path"
	"sort"
	"strconv"
	"strings"
	"time"
)

const maxConversionTime = time.Hour
const maxConversionDuration = 4 * time.Hour

// Force the expected demuxer rather than auto-detecting playlists, disc
// layouts, scripts, external URLs, image sequences, or other containers that
// may refer to a second resource. The operator must explicitly enable FFmpeg.
var inputDemuxer = map[string]string{
	"mp4": "mov", "webm": "matroska", "mkv": "matroska", "mov": "mov", "m4v": "mov",
	"avi": "avi", "mpeg": "mpeg", "mpg": "mpeg", "mpe": "mpeg", "vob": "mpeg",
	"ts": "mpegts", "mts": "mpegts", "m2ts": "mpegts", "m2t": "mpegts",
	"wmv": "asf", "asf": "asf", "flv": "flv", "3gp": "mov", "3g2": "mov",
	"ogv": "ogg", "ogg": "ogg",
}

func acceptedExtensions(conversion bool) []string {
	if !conversion {
		return []string{"mp4", "webm"}
	}
	list := make([]string, 0, len(inputDemuxer))
	for x := range inputDemuxer {
		list = append(list, x)
	}
	sort.Strings(list)
	return list
}

type uploadFormat struct {
	title, outMIME, demuxer string
	normalize               bool
}

func (s *watchServer) formatFor(r *http.Request) (uploadFormat, int, string) {
	mt, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || !(strings.HasPrefix(mt, "video/") || mt == "application/octet-stream" || mt == "application/ogg" || mt == "application/x-matroska") {
		return uploadFormat{}, http.StatusUnsupportedMediaType, "Choose a supported local video file."
	}
	title, unescapeErr := url.PathUnescape(r.Header.Get("X-File-Name"))
	title, valid := clean(path.Base(strings.ReplaceAll(title, "\\", "/")), 160)
	if unescapeErr != nil || !valid || title == "." || title == "/" {
		title = "Room video"
	}
	ext := strings.TrimPrefix(strings.ToLower(path.Ext(title)), ".")
	if ext == "" {
		switch mt {
		case "video/mp4":
			ext = "mp4"
		case "video/webm":
			ext = "webm"
		}
	}
	demuxer := inputDemuxer[ext]
	if demuxer == "" {
		return uploadFormat{}, http.StatusUnsupportedMediaType, "This video format isn’t supported."
	}
	option := r.Header.Get("X-Normalize")
	if option != "" && option != "true" && option != "false" {
		return uploadFormat{}, http.StatusBadRequest, "The video optimization option is invalid."
	}
	outMIME := "video/mp4"
	normalize := option == "true" || (ext != "mp4" && ext != "webm")
	if normalize && s.ffmpeg == "" {
		return uploadFormat{}, http.StatusUnsupportedMediaType, "This video needs conversion. Ask the administrator to enable FFmpeg, or choose MP4 or WebM."
	}
	if !normalize && ext == "webm" {
		outMIME = "video/webm"
	}
	return uploadFormat{title, outMIME, demuxer, normalize}, 0, ""
}

func supportedContainer(f *os.File, kind string) bool {
	var head [12]byte
	if _, err := f.ReadAt(head[:], 0); err != nil {
		return false
	}
	if kind == "video/webm" {
		return bytes.Equal(head[:4], []byte{0x1a, 0x45, 0xdf, 0xa3})
	}
	return kind == "video/mp4" && string(head[4:8]) == "ftyp"
}

var errOutputSize = errors.New("normalization output exceeds the size limit")
var errOutputDuration = errors.New("normalization output exceeds the duration limit")
var errMediaEncoding = errors.New("video conversion failed")

type boundedMovieWriter struct {
	writer    io.Writer
	remaining int64
	cancel    context.CancelFunc
	overflow  bool
}

func (b *boundedMovieWriter) Write(p []byte) (int, error) {
	if int64(len(p)) > b.remaining {
		b.overflow = true
		b.cancel()
		return 0, errOutputSize
	}
	n, err := b.writer.Write(p)
	b.remaining -= int64(n)
	if err != nil {
		b.cancel()
	}
	return n, err
}

// Keep only a fixed-size progress line; media tags and diagnostics are never
// stored, returned, or logged. FFmpeg emits progress and errors on stderr.
type progressWriter struct {
	line [256]byte
	n    int
	skip bool
	max  int64
}

func (p *progressWriter) Write(b []byte) (int, error) {
	for _, c := range b {
		if c == '\n' {
			if !p.skip {
				if val, ok := strings.CutPrefix(strings.TrimSuffix(string(p.line[:p.n]), "\r"), "out_time_us="); ok {
					if us, err := strconv.ParseInt(val, 10, 64); err == nil && us > p.max {
						p.max = us
					}
				}
			}
			p.n, p.skip = 0, false
		} else if !p.skip {
			if p.n == len(p.line) {
				p.skip = true
			} else {
				p.line[p.n] = c
				p.n++
			}
		}
	}
	return len(b), nil
}

func (s *watchServer) normalize(parent context.Context, demuxer, input string, output *os.File) error {
	ctx, cancel := context.WithTimeout(parent, maxConversionTime)
	defer cancel()
	// The output is a fragmented MP4 on stdout, so even a failed or hostile
	// conversion cannot write a single byte past the disk reservation.
	prog := &progressWriter{}
	sink := &boundedMovieWriter{writer: output, remaining: s.limit, cancel: cancel}
	args := []string{
		"-nostdin", "-hide_banner", "-loglevel", "error", "-nostats", "-progress", "pipe:2",
		"-max_alloc", "67108864", "-abort_on", "empty_output",
		"-filter_threads", "1", "-filter_complex_threads", "1",
		"-protocol_whitelist", "file", "-format_whitelist", demuxer,
		"-probesize", "8388608", "-analyzeduration", "10000000",
		"-threads", "2", "-max_pixels", "16777216", "-f", demuxer, "-i", input,
		"-map", "0:V:0", "-map", "0:a:0?", "-map_metadata", "-1", "-map_chapters", "-1", "-sn", "-dn",
		"-t", strconv.FormatInt(int64(maxConversionDuration/time.Second)+2, 10),
		"-vf", `scale=w=min(iw\,1920):h=min(ih\,1080):force_original_aspect_ratio=decrease:force_divisible_by=2`,
		"-fpsmax", "30", "-threads", "2", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p",
		"-crf", "23", "-maxrate", "5000k", "-bufsize", "10000k",
		"-c:a", "aac", "-ac", "2", "-b:a", "128k",
		"-movflags", "frag_keyframe+empty_moov+default_base_moof", "-frag_duration", "2000000",
		"-f", "mp4", "pipe:1",
	}
	if demuxer == "mov" {
		// Treat QuickTime references as untrusted; do not open their paths.
		for i := range args {
			if args[i] == "-i" {
				options := []string{"-enable_drefs", "0", "-use_absolute_path", "0"}
				args = append(append(append([]string(nil), args[:i]...), options...), args[i:]...)
				break
			}
		}
	}
	cmd := exec.CommandContext(ctx, s.ffmpeg, args...)
	cmd.Dir = s.tmp
	cmd.Stdout = sink
	cmd.Stderr = prog
	cmd.WaitDelay = 2 * time.Second
	err := cmd.Run()
	if sink.overflow {
		return errOutputSize
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if err != nil || !supportedContainer(output, "video/mp4") {
		return errMediaEncoding
	}
	if prog.max >= maxConversionDuration.Microseconds() {
		return errOutputDuration
	}
	return nil
}
