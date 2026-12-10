# Playback and subtitles

## Watch a video from a link

1. Connect to the server and enter the room as usual. In the player, use **Choose video** or drag a file in as before. To use a link instead, open **Add video by link**, paste a direct HTTPS link to a video file and select **Load video link**.
2. Wait for Lanowatch to prepare the video. Everyone can see who added it and its progress. A percentage appears when the file size is known. The server receives the uploader's file or fetches the linked file; viewers stream the prepared result without downloading a separate file. Once it's ready, anyone in the room can press Play to begin synced playback.
3. If a video is already in the player, a file or link added by another viewer is a **proposal**. The current video keeps playing. Its uploader can choose **Queue next** to save one proposal without interrupting playback, choose **Replace and play** to start the new film immediately, or decline it. When the current film ends, an approved next video loads for the room and waits for someone to press Play. **Load queued video** switches early if you don't want to wait. Fullscreen shows a brief corner notification instead of the full proposal controls. The person who proposed the new film can cancel it. The current uploader can also remove the current video.
4. If the link option is unavailable, the operator needs to [allow the source host on the server](linux-server.md#allow-direct-video-links-optional). Use the file picker for videos that require a login, redirect through a download page, or are hosted on a domain the operator hasn't approved.

Only share files that you have permission to share. A direct, supported file on an approved host is required; this isn't a browser for arbitrary sites or streaming services.

### Subtitles are personal

Select **CC** beside fullscreen to choose an available track, turn captions off, or open a local UTF-8 `.srt` or `.vtt` file. Size, color, timing offset and subtitle speed are saved on your device. Offset and speed affect local and room subtitle files, not the film or other viewers. A file opened from **CC** stays on your device unless you explicitly select **Share with room**.

In Direct, all members can share subtitles up to 512 KB for the current film. In Shared, only the host and contributors with media access can share. Use **Subtitle file** below the player to choose and share a file, or **Subtitle link** to paste a direct HTTPS SRT/WebVTT link from a server-approved host. A Shared observer can still open personal subtitles under **CC**. You can mix a video upload or video link with either subtitle option. Other viewers choose the new **Room** track under **CC**, or leave it off. The server fetches linked subtitles; it never sends the original link to other viewers. Shared tracks are temporary and belong to that film. Burned-in subtitles are part of the picture and can't be changed. Selectable embedded tracks only appear if the browser can read them; Lanowatch doesn't extract every embedded format or find subtitles on websites.

## Formats

A compatible H.264/AAC MP4 or VP8/VP9 WebM can stream as-is. On the server, install FFmpeg (`sudo apt install -y ffmpeg`) and add `--ffmpeg ffmpeg` to the launch command for common additional formats. Supported codecs depend on the FFmpeg install. DRM-protected media isn't supported. Only share videos you have the right to share.
