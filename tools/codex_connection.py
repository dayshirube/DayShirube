"""Bridge のセットアップ画面から Codex CLI の状態と接続を確認する。"""

import asyncio
import json
import re
import subprocess
import threading
from contextlib import asynccontextmanager
from pathlib import Path

from codex_setup import is_managed, state_dir


def sqlite_args(executable: str, state: Path | None = None) -> list[str]:
    if state is None and not is_managed(executable):
        return []
    state = state or state_dir()
    state.mkdir(parents=True, exist_ok=True)
    return ["-c", f"sqlite_home={json.dumps(str(state))}"]


_TEST_LOCK = threading.Lock()
_REPLY = "BRIDGE_CODEX_OK"
MANAGED_PREFERENCES_ERROR = "Failed to synchronize managed preferences"


def login_state(executable: str, cwd: Path) -> str:
    try:
        result = subprocess.run([executable, "login", "status"], cwd=cwd, capture_output=True,
                                text=True, errors="replace", timeout=8)
    except (OSError, subprocess.TimeoutExpired):
        return "unknown"
    if result.returncode == 0:
        return "signed_in"
    if "not logged in" in (result.stdout + result.stderr).casefold():
        return "signed_out"
    return "unknown"


def billing(executable: str, cwd: Path, *, env: dict | None = None, options=()) -> str | None:
    """ログインの種類: ChatGPT のプラン（subscription）か API キー（api・従量課金）か。分からなければ None。"""
    try:
        result = subprocess.run([executable, *options, "login", "status"], cwd=cwd, capture_output=True,
                                text=True, errors="replace", timeout=8, env=env)
    except (OSError, subprocess.TimeoutExpired):
        return None
    if result.returncode != 0:
        return None
    out = (result.stdout + result.stderr).casefold()
    if "api key" in out:
        return "api"
    if "chatgpt" in out:
        return "subscription"
    return None


@asynccontextmanager
async def app_server(executable: str, cwd: Path, *, chat_args: list[str] | None = None):
    args = chat_args if chat_args is not None else [executable, "app-server", *sqlite_args(executable)]
    process = await asyncio.create_subprocess_exec(
        *args, cwd=cwd, start_new_session=chat_args is not None,
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL, limit=8 * 1024 * 1024,
    )
    sequence = 0

    async def exchange(method: str, params: dict, notify: bool = False) -> dict:
        nonlocal sequence
        sequence += 1
        message = {"method": method, "params": params}
        if not notify:
            message["id"] = sequence
        process.stdin.write(json.dumps(message).encode() + b"\n")
        await process.stdin.drain()
        if not notify:
            while line := await process.stdout.readline():
                packet = json.loads(line)
                if packet.get("id") == sequence and ("result" in packet or "error" in packet):
                    if "error" in packet:
                        if MANAGED_PREFERENCES_ERROR in str(packet["error"].get("message", "")):
                            raise ValueError(MANAGED_PREFERENCES_ERROR)
                        raise ValueError(f"Codex CLI が {method} の情報を返せませんでした。")
                    return packet.get("result") or {}
            raise ValueError("Codex CLI から情報を取得できませんでした。")
        return {}

    try:
        await exchange("initialize", {"clientInfo": {"name": "bridge", "version": "1"}})
        await exchange("initialized", {}, notify=True)
        yield exchange
    finally:
        if process.returncode is None:
            try:
                process.kill()
            except ProcessLookupError:
                pass
        await process.wait()


async def _read_models(executable: str, cwd: Path) -> tuple[str | None, list[list[str]]]:
    async with app_server(executable, cwd) as exchange:
        result = await exchange("config/read", {"cwd": str(cwd)})
        config = result.get("config") or {}
        model = config.get("model")
        default = model if isinstance(model, str) and model else None
        choices = {}
        params = {"includeHidden": False, "limit": 100}
        if provider := config.get("model_provider"):
            params["modelProvider"] = provider
        try:
            while True:
                page = await exchange("model/list", params)
                for entry in page.get("data", []):
                    model_id = entry.get("model")
                    if not isinstance(model_id, str) or not re.fullmatch(r"[\w.:-]{1,60}", model_id) or entry.get("hidden"):
                        continue
                    choices.setdefault(model_id, entry.get("displayName") or model_id)
                    if default is None and entry.get("isDefault"):
                        default = model_id
                cursor = page.get("nextCursor")
                if not cursor or cursor == params.get("cursor"):
                    break
                params["cursor"] = cursor
        except ValueError:
            pass
        return default, [[model_id, label] for model_id, label in choices.items()]


def model_settings(executable: str, cwd: Path) -> tuple[str | None, list[list[str]]]:
    try:
        return asyncio.run(asyncio.wait_for(_read_models(executable, cwd), timeout=12))
    except (OSError, ValueError, asyncio.TimeoutError):
        return None, []


def subscription_allowance(executable: str, cwd: Path) -> tuple[str, dict]:
    async def read():
        async with app_server(executable, cwd) as exchange:
            account = (await exchange("account/read", {"refreshToken": False})).get("account") or {}
            if account.get("type") != "chatgpt" or not account.get("email"):
                return "", {}
            return account["email"], await exchange("account/rateLimits/read", {})

    return asyncio.run(asyncio.wait_for(read(), timeout=15))


async def _check_chat_start(executable: str, cwd: Path, workspace: Path) -> None:
    import codex_chat

    async with app_server(executable, cwd, chat_args=codex_chat.argv(executable, workspace, "safe")) as exchange:
        await exchange("thread/start", {"cwd": str(cwd), "ephemeral": True, "sandbox": "workspace-write",
                                        "approvalPolicy": "on-request", "approvalsReviewer": "user"})


def test_connection(executable: str, cwd: Path, *, workspace: Path | None = None) -> None:
    """確認用の一言を送り、返答を検証する。Bridge の会話として保存しない。"""
    if not _TEST_LOCK.acquire(blocking=False):
        raise ValueError("接続テストを実行中です。完了を待ってください。")
    try:
        if workspace is not None:
            try:
                asyncio.run(asyncio.wait_for(_check_chat_start(executable, cwd, workspace), timeout=12))
            except asyncio.TimeoutError as ex:
                raise ValueError("Codex の会話の初期化が時間内に終わりませんでした") from ex
        args = [
            executable, "exec", "--json", "--ephemeral", "--skip-git-repo-check",
            "--sandbox", "read-only", "-c", 'approval_policy="never"', *sqlite_args(executable),
            "-C", str(cwd), f"接続確認です。ツールやファイル操作をせず、{_REPLY} だけを返してください。",
        ]
        try:
            result = subprocess.run(args, cwd=cwd, stdin=subprocess.DEVNULL, capture_output=True,
                                    text=True, errors="replace", timeout=60)
        except subprocess.TimeoutExpired as ex:
            raise ValueError("Codex の応答が時間内に届きませんでした。初回の索引作成やネットワークの状態を確認して再試行してください。") from ex
        answered = completed = False
        for line in result.stdout.splitlines():
            try:
                event = json.loads(line)
            except ValueError:
                continue
            if event.get("type") == "item.completed":
                item = event.get("item") or {}
                answered |= item.get("type") in {"agent_message", "assistant_message"} and str(item.get("text") or "").strip() == _REPLY
            completed |= event.get("type") == "turn.completed"
        if result.returncode != 0 or not (answered and completed):
            if login_state(executable, cwd) == "signed_out":
                raise ValueError("Codex にログインしてください。")
            raise ValueError("Codex の確認用応答を受け取れませんでした。ログイン、通信、利用可能なモデルを確認してください。")
    finally:
        _TEST_LOCK.release()
