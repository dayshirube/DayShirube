"""Run the installed Claude Code for a test, answering its permission questions like the chat does."""
import json
import subprocess
import threading

import chat_approve
import chat_approve_stdio


def run(argv, approvals, *, cwd, env, timeout, message="go"):
    argv = [*argv, "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"]
    proc = subprocess.Popen(argv, cwd=cwd, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    err = []
    drain = threading.Thread(target=lambda: err.append(proc.stderr.read()), daemon=True)
    drain.start()
    timer = threading.Timer(timeout, proc.kill)
    timer.start()
    prompts, out = chat_approve_stdio.Prompts(approvals, proc.stdin), []
    try:
        proc.stdin.write(chat_approve.user_line([{"type": "text", "text": message}]))
        proc.stdin.flush()
        for line in proc.stdout:
            out.append(line)
            j = json.loads(line)
            if not prompts.handle(j) and j.get("type") == "result":
                prompts.result()
        proc.wait()
        drain.join(5)
    finally:
        timer.cancel()
        prompts.close()
        proc.stdout.close()
        proc.stderr.close()
    return subprocess.CompletedProcess(argv, proc.returncode, "".join(out), "".join(err))
