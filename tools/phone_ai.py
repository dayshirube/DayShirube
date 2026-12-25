"""A paired phone can start a fresh safe chat and follow only its own request."""
import hashlib
import json
import re
import sys
import threading
import time
import uuid

import phone_files
import webpush


def _finish_state(event):
    return "stopped" if event.get("stopped") else "failed" if event.get("ok") is False else "done"


def _progress(result, *, summary=False):
    # Only the masked card from chat_approve, never raw tool input or output.
    blocks = {}
    approvals = {}
    decision = None
    finish = {}
    for event in result["events"]:
        kind = event.get("k")
        if event.get("sub"):
            continue
        key = event.get("id")
        if kind == "approve":
            card = {field: event.get(field, "") for field in ("id", "name", "summary", "text")}
            card.update({field: event[field] for field in ("effects", "note", "facts", "unsandboxed", "outside", "key_files", "agent_label", "web") if event.get(field)})
            approvals[key] = card
        elif kind == "approved":
            approvals.pop(key, None)
            answer = event.get("allow")
            outcome = "expired" if event.get("expired") else (
                "allowed" if answer is True else "denied" if answer is False else "closed")
            decision = {"id": key, "outcome": outcome}
        elif kind == "done":
            finish = event
        elif not summary and kind in ("delta", "text") and isinstance(event.get("text"), str):
            if kind == "text":
                blocks[key] = [event["text"]]
            else:
                blocks.setdefault(key, []).append(event["text"])
    state = "approval" if approvals else "running"
    if result["done"]:
        state = _finish_state(finish)
    if summary:
        return state
    text = "\n\n".join("".join(parts) for parts in blocks.values())
    progress = {"state": state, "text": text[-20000:], "truncated": len(text) > 20000}
    if state == "approval":
        progress["approval"] = next(iter(approvals.values()))
    if decision:
        progress["decision"] = decision
    return progress


class PhoneAI:
    def __init__(self, agents, start, poll, stop, lock, approve, *, workspace=None):
        self.agents, self.start, self.poll, self.stop = agents, start, poll, stop
        self.approve = approve
        self.lock = lock
        self.instance = uuid.uuid4().hex
        self.requests = {}
        self.deliveries = {}
        self.notices = {}
        self.results = {}
        self.workspace = workspace

    def _subscribed(self, device):
        return self.workspace is not None and webpush.subscribed(self.workspace, device)

    def _watch(self, device, job, title=""):
        # The phone may go offline immediately after submission. Read only new
        # events and keep delivery off the chat lock and the request thread.
        cursor, finish, announced = 0, {}, None
        pending = {}
        notice = None
        tag = "pc-ai-" + uuid.uuid4().hex
        while True:
            try:
                batch = self.poll(job, cursor)
            except ValueError:
                with self.lock:
                    self.notices.pop((device, notice), None)
                return
            cursor = batch["next"]
            for event in batch["events"]:
                if event.get("sub"):
                    continue
                if event["k"] == "approve":
                    pending[event["id"]] = None
                elif event["k"] == "approved":
                    pending.pop(event["id"], None)
                elif event["k"] == "done":
                    finish = event
            # Only the oldest open card can be answered. A handoff may
            # produce a done event before the job itself has finished.
            current = next(iter(pending), None)
            if notice and (batch["done"] or current != announced):
                with self.lock:
                    self.notices.pop((device, notice), None)
                notice = None
            if batch["done"] or (current and current != announced):
                state = _finish_state(finish) if batch["done"] else "approval"
                # Navigation tokens are independent of the notification replacement tag.
                notice = uuid.uuid4().hex
                with self.lock:
                    if state == "approval":
                        self.notices[device, notice] = (job, current)
                    else:
                        results = self.results.setdefault(device, {})
                        results[notice] = (job, title)
                        if len(results) > 30:
                            del results[next(iter(results))]
                try:
                    webpush.phone_ai(self.workspace, device, tag, state, notice=notice)
                except Exception:
                    # Do not disclose tokens, endpoints or chat data in errors.
                    sys.stderr.write("[phone-ai] Push delivery failed\n")
            if batch["done"]:
                return
            announced = current
            time.sleep(1)

    def _notice(self, device, data):
        answer = data["kind"] == "ai_notice_answer"
        fields = {"kind", "notice", "allow"} if answer else {"kind", "notice"}
        if (set(data) != fields or not isinstance(data["notice"], str)
                or not re.fullmatch("[0-9a-f]{32}", data["notice"])
                or (answer and not isinstance(data["allow"], bool))):
            raise ValueError("invalid notice")
        key = device, data["notice"]
        with self.lock:
            if data["kind"] == "ai_result":
                entry = self.results.get(device, {}).get(data["notice"])
                if entry:
                    job, title = entry
                    try:
                        result = _progress(self.poll(job, 0))
                    except ValueError:
                        return {"state": "closed"}
                    if result["state"] in ("done", "failed", "stopped"):
                        return {"title": title, "state": result["state"], "text": result["text"],
                                "truncated": result["truncated"]}
                return {"state": "closed"}
            pair = self.notices.get(key)
            if not pair:
                return {"state": "closed"}
            job, expected = pair
            try:
                card = _progress(self.poll(job, 0)).get("approval")
                if not card or card["id"] != expected:
                    return {"state": "closed"}
                if not answer:
                    return {"state": "approval", "approval": {k: v for k, v in card.items() if k != "id"}}
                self.approve(job, expected, data["allow"], remember=False)
            except ValueError:
                return {"state": "closed"}
            self.notices.pop(key, None)
            return {"state": "allowed" if data["allow"] else "denied"}

    def _list(self, device, data):
        ids = data.get("request_ids")
        if (set(data) != {"kind", "instance", "request_ids"} or not isinstance(ids, list)
                or not 1 <= len(ids) <= 30
                or any(not isinstance(i, str) or not re.fullmatch("[a-f0-9]{32}", i) for i in ids)):
            raise ValueError("invalid request list")
        if data["instance"] != self.instance:
            return {"error": "ai_expired"}
        rows = []
        for rid in dict.fromkeys(ids):
            with self.lock:
                record = self.requests.get((device, rid))
            if record:
                try:
                    state = _progress(self.poll(record[1], 0), summary=True)
                except ValueError:
                    continue
                rows.append(dict(record[2], request_id=rid, state=state))
        return {"requests": rows}

    def available(self):
        return [{"id": a["id"], "label": a["label"]} for a in self.agents()
                if a.get("ok") and any(m[0] == "safe" for m in a.get("modes", []))]

    def handle(self, device, data):
        if not isinstance(device, str) or not device or not isinstance(data, dict):
            raise ValueError("invalid request")
        if data == {"kind": "ai_options"}:
            return {"agents": self.available(), "instance": self.instance, "push": self._subscribed(device)}
        kind = data.get("kind")
        if kind == "ai_list":
            return self._list(device, data)
        if kind in ("ai_notice", "ai_notice_answer", "ai_result"):
            return self._notice(device, data)
        fields = {"kind", "instance", "request_id"}
        if kind == "ai_start":
            fields |= {"agent", "message"}
        elif kind == "ai_file":
            fields.add("file_id")
            if not isinstance(data.get("file_id"), str) or not re.fullmatch("[a-f0-9]{32}", data["file_id"]):
                raise ValueError("invalid file id")
        elif kind == "ai_followup":
            fields |= {"parent_id", "message"}
            if (not isinstance(data.get("parent_id"), str)
                    or not re.fullmatch("[0-9a-f]{32}", data["parent_id"])
                    or data["parent_id"] == data.get("request_id")):
                raise ValueError("invalid parent")
        elif kind == "ai_approve":
            fields |= {"approval_id", "allow"}
            if (not isinstance(data.get("allow"), bool) or not isinstance(data.get("approval_id"), str)
                    or not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", data["approval_id"])):
                raise ValueError("invalid decision")
        if kind not in ("ai_file", "ai_start", "ai_followup", "ai_status", "ai_stop", "ai_approve") or set(data) != fields:
            raise ValueError("invalid operation")
        rid = data["request_id"]
        if not isinstance(rid, str) or not re.fullmatch("[a-f0-9]{32}", rid):
            raise ValueError("invalid request id")
        # A new server has lost its in-memory job list. Never restart an old request.
        if data["instance"] != self.instance:
            return {"error": "ai_expired"}
        key = (device, rid)
        with self.lock:
            record = self.requests.get(key)
            if kind in ("ai_start", "ai_followup"):
                message = data["message"]
                agent = data.get("agent")
                parent_id = data.get("parent_id")
                if not isinstance(message, str) or not message.strip() or len(message) > 20000:
                    raise ValueError("invalid message")
                fingerprint = hashlib.sha256(json.dumps([agent, parent_id, message]).encode()).digest()
                if record:
                    if record[0] != fingerprint:
                        return {"error": "ai_conflict"}
                else:
                    args = {"message": message.strip(), "mode": "safe"}
                    if parent_id:
                        # Resolve both agent and thread locally, only on the first submission.
                        parent = self.requests.get((device, parent_id))
                        if not parent:
                            return {"error": "ai_missing"}
                        try:
                            previous = self.poll(parent[1], 0)
                        except ValueError:
                            return {"error": "ai_expired"}
                        sid = previous.get("session")
                        if not sid or _progress(previous, summary=True) != "done":
                            return {"error": "ai_cannot_resume"}
                        agent = parent[2]["agent"]
                        args.update(session=sid, active_session=sid)
                    if not isinstance(agent, str) or not any(a["id"] == agent for a in self.available()):
                        return {"error": "ai_unavailable"}
                    delivery = phone_files.Delivery(self.workspace) if self.workspace else None
                    try:
                        # This keyword is never part of the client-supplied request.
                        kwargs = {"phone_delivery": delivery} if delivery else {}
                        job = self.start(dict(args, agent=agent), **kwargs)
                    except (ValueError, OSError, RuntimeError):
                        return {"error": "ai_cannot_resume" if parent_id else "ai_unavailable"}
                    summary = {"title": message.strip().splitlines()[0][:60],
                               "agent": agent, "created": int(time.time())}
                    record = self.requests[key] = (fingerprint, job, summary)
                    if delivery:
                        self.deliveries[key] = delivery
                    if self._subscribed(device):
                        threading.Thread(target=self._watch, args=(device, job, summary["title"]),
                                         daemon=True).start()
            if not record:
                return {"error": "ai_missing"}
            if kind == "ai_approve":
                # Resolve the job from the paired device and ticket, never from the client.
                # The approval queue checks expiration and concurrent answers under its own lock.
                try:
                    current = _progress(self.poll(record[1], 0))
                    if current.get("approval", {}).get("id") != data["approval_id"]:
                        return {"error": "ai_approval_closed"}
                    self.approve(record[1], data["approval_id"], data["allow"], remember=False)
                except ValueError:
                    return {"error": "ai_approval_closed"}
            if kind == "ai_stop":
                self.stop(record[1])
            try:
                result = _progress(self.poll(record[1], 0))
            except ValueError:
                return {"error": "ai_expired"}
            delivery = self.deliveries.get(key) if result["state"] == "done" else None
        # Never hold the shared chat lock while reading or converting files.
        if kind == "ai_file":
            return delivery.fetch(data["file_id"]) if delivery else {"error": "ai_file_missing"}
        if delivery and (files := delivery.manifest()):
            result["files"] = files
        return result
