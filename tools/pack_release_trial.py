"""Offline rehearsal only. No credentials, external destinations or reusable approvals."""
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, replace
import hashlib
import json
from threading import Lock


@dataclass(frozen=True)
class Ticket:
    baseline: str
    candidate: str
    expires: int


class TrialDestination:
    """A single test channel. An uncertain receipt must be reconciled before retry."""

    def __init__(self, baseline):
        self.lock = Lock()
        self.latest = baseline
        self.pending = set()
        self.receipts = []
        self.attempts = 0

    def submit(self, ticket, candidate, now, *, lose_reply=False):
        with self.lock:
            if candidate in self.pending:
                return "unknown"
            if candidate in self.receipts:
                return "duplicate"
            if now >= ticket.expires or ticket.candidate != candidate or ticket.baseline != self.latest:
                return "blocked"
            self.pending.add(candidate)
            self.attempts += 1
            self.receipts.append(candidate)
            self.latest = candidate
            if lose_reply:
                return "unknown"
            self.pending.remove(candidate)
            return "received"

    def reconcile(self, candidate):
        with self.lock:
            if candidate not in self.receipts:
                return "unknown"
            self.pending.discard(candidate)
            return "confirmed"


def rehearse_delivery(report):
    # Bind the exercise to this comparison, including its findings. Never send its contents.
    candidate = hashlib.sha256(json.dumps(report, sort_keys=True).encode()).hexdigest()
    ticket = Ticket("fixture", candidate, 10)
    destination = TrialDestination(ticket.baseline)
    checks = {}
    checks["substitution"] = destination.submit(ticket, "other", 1) == "blocked"
    checks["expiry"] = destination.submit(ticket, candidate, 10) == "blocked" and not destination.attempts
    with ThreadPoolExecutor(max_workers=2) as pool:
        other = replace(ticket, candidate="other")
        jobs = [pool.submit(destination.submit, t, t.candidate, 1) for t in (ticket, other)]
        checks["concurrent"] = (sorted(j.result() for j in jobs) == ["blocked", "received"]
                                and destination.attempts == 1 and len(destination.receipts) == 1)
    destination = TrialDestination(ticket.baseline)
    checks["unknown"] = (destination.submit(ticket, candidate, 1, lose_reply=True) == "unknown"
                         and destination.submit(ticket, candidate, 2) == "unknown"
                         and destination.reconcile(candidate) == "confirmed"
                         and destination.submit(ticket, candidate, 3) == "duplicate"
                         and destination.attempts == 1 and destination.receipts == [candidate])
    return {"passed": [k for k, ok in checks.items() if ok], "failed": [k for k, ok in checks.items() if not ok]}
