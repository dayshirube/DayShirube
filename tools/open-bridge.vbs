' Open Bridge: start the server if stopped, then open http://localhost:8765/ in the browser.
' Keep this file ASCII-only with CRLF line endings: WSH reads .vbs as Shift-JIS, and UTF-8 Japanese
' comments can swallow the line break so the next line becomes part of the comment.
Set sh = CreateObject("WScript.Shell")
sh.Run "wsl.exe -d Ubuntu --exec bash -c ""export XDG_RUNTIME_DIR=/run/user/$(id -u); systemctl --user start bridge-serve; pgrep -fx 'sleep infinity' >/dev/null || exec sleep infinity""", 0, False
WScript.Sleep 2500
sh.Run "http://localhost:8765/"
