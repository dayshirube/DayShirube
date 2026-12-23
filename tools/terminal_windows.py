"""Native PowerShell sessions using the Windows pseudoconsole and a per-session job."""
from __future__ import annotations

import ctypes as C
from ctypes import wintypes as W
import subprocess
import threading

from windows_host import POWERSHELL

_kernel = C.WinDLL("kernel32", use_last_error=True)
_SIZE = C.c_size_t
_PTR = C.c_void_p
_ATTRIBUTE_PSEUDOCONSOLE = 0x00020016
_ATTRIBUTE_JOB_LIST = 0x0002000D
_EXTENDED_STARTUPINFO_PRESENT = 0x00080000
_CREATE_UNICODE_ENVIRONMENT = 0x00000400
_JOB_EXTENDED_LIMITS = 9
_KILL_ON_JOB_CLOSE = 0x2000
_WAIT_TIMEOUT = 258


class Coord(C.Structure):
    _fields_ = [("x", C.c_short), ("y", C.c_short)]


class StartupInfo(C.Structure):
    _fields_ = [
        ("size", W.DWORD), ("reserved", W.LPWSTR), ("desktop", W.LPWSTR), ("title", W.LPWSTR),
        ("x", W.DWORD), ("y", W.DWORD), ("width", W.DWORD), ("height", W.DWORD),
        ("columns", W.DWORD), ("rows", W.DWORD), ("fill", W.DWORD), ("flags", W.DWORD),
        ("show", W.WORD), ("reserved_size", W.WORD), ("reserved_bytes", _PTR),
        ("stdin", W.HANDLE), ("stdout", W.HANDLE), ("stderr", W.HANDLE),
    ]


class StartupInfoEx(C.Structure):
    _fields_ = [("startup", StartupInfo), ("attributes", _PTR)]


class ProcessInfo(C.Structure):
    _fields_ = [("process", W.HANDLE), ("thread", W.HANDLE), ("pid", W.DWORD), ("tid", W.DWORD)]


class BasicLimits(C.Structure):
    _fields_ = [
        ("process_time", C.c_longlong), ("job_time", C.c_longlong), ("flags", W.DWORD),
        ("min_working_set", _SIZE), ("max_working_set", _SIZE), ("active_process_limit", W.DWORD),
        ("affinity", _SIZE), ("priority", W.DWORD), ("schedule", W.DWORD),
    ]


class ExtendedLimits(C.Structure):
    _fields_ = [
        ("basic", BasicLimits), ("io_counters", C.c_ulonglong * 6),
        ("process_memory", _SIZE), ("job_memory", _SIZE),
        ("peak_process_memory", _SIZE), ("peak_job_memory", _SIZE),
    ]


def _api(name, result, *args):
    fn = getattr(_kernel, name)
    fn.restype = result
    fn.argtypes = args
    return fn


_open_pipe = _api("CreatePipe", W.BOOL, C.POINTER(W.HANDLE), C.POINTER(W.HANDLE), _PTR, W.DWORD)
_close = _api("CloseHandle", W.BOOL, W.HANDLE)
_create_console = _api("CreatePseudoConsole", C.c_long, Coord, W.HANDLE, W.HANDLE, W.DWORD, C.POINTER(W.HANDLE))
_resize_console = _api("ResizePseudoConsole", C.c_long, W.HANDLE, Coord)
_close_console = _api("ClosePseudoConsole", None, W.HANDLE)
_init_attributes = _api("InitializeProcThreadAttributeList", W.BOOL, _PTR, W.DWORD, W.DWORD, C.POINTER(_SIZE))
_set_attribute = _api("UpdateProcThreadAttribute", W.BOOL, _PTR, W.DWORD, _SIZE, _PTR, _SIZE, _PTR, _PTR)
_delete_attributes = _api("DeleteProcThreadAttributeList", None, _PTR)
_create_job = _api("CreateJobObjectW", W.HANDLE, _PTR, W.LPCWSTR)
_set_job = _api("SetInformationJobObject", W.BOOL, W.HANDLE, C.c_int, _PTR, W.DWORD)
_create_process = _api("CreateProcessW", W.BOOL, W.LPCWSTR, W.LPWSTR, _PTR, _PTR, W.BOOL, W.DWORD, _PTR,
                       W.LPCWSTR, C.POINTER(StartupInfoEx), C.POINTER(ProcessInfo))
_read_file = _api("ReadFile", W.BOOL, W.HANDLE, _PTR, W.DWORD, C.POINTER(W.DWORD), _PTR)
_write_file = _api("WriteFile", W.BOOL, W.HANDLE, _PTR, W.DWORD, C.POINTER(W.DWORD), _PTR)
_wait = _api("WaitForSingleObject", W.DWORD, W.HANDLE, W.DWORD)
_exit_code = _api("GetExitCodeProcess", W.BOOL, W.HANDLE, C.POINTER(W.DWORD))


def _check(result):
    if not result:
        raise C.WinError(C.get_last_error())
    return result


def _pipe():
    reader, writer = W.HANDLE(), W.HANDLE()
    _check(_open_pipe(C.byref(reader), C.byref(writer), None, 0))
    return reader.value, writer.value


def _launch(cwd, console, job, env):
    cmd = C.create_unicode_buffer(subprocess.list2cmdline([POWERSHELL, "-NoLogo"]))
    entries = sorted(env.items(), key=lambda entry: entry[0].upper())
    environment = C.create_unicode_buffer("\0".join(f"{k}={v}" for k, v in entries) + "\0")
    size = _SIZE()
    _init_attributes(None, 2, 0, C.byref(size))
    attributes = C.create_string_buffer(size.value)
    _check(_init_attributes(attributes, 2, 0, C.byref(size)))
    try:
        jobs = (W.HANDLE * 1)(job)
        _check(_set_attribute(attributes, 0, _ATTRIBUTE_JOB_LIST, jobs, C.sizeof(jobs), None, None))
        _check(_set_attribute(attributes, 0, _ATTRIBUTE_PSEUDOCONSOLE, console, C.sizeof(W.HANDLE), None, None))
        startup, proc = StartupInfoEx(), ProcessInfo()
        startup.startup.size = C.sizeof(startup)
        # Explicit null handles let ConPTY supply the streams even when serve has redirected stdio.
        startup.startup.flags = subprocess.STARTF_USESTDHANDLES
        startup.attributes = C.cast(attributes, _PTR)
        _check(_create_process(POWERSHELL, cmd, None, None, False,
                               _EXTENDED_STARTUPINFO_PRESENT | _CREATE_UNICODE_ENVIRONMENT,
                               environment, cwd, C.byref(startup), C.byref(proc)))
        _close(proc.thread)
        return proc.process
    finally:
        _delete_attributes(attributes)


class PseudoConsole:
    def __init__(self, cwd, cols, rows, env):
        self.control = threading.Lock()
        self.write_lock = threading.Lock()
        self.finished = threading.Event()
        self.code = None
        self.console = W.HANDLE()
        self.job = self.input = self.output = None
        console_input = console_output = None
        try:
            console_input, self.input = _pipe()
            self.output, console_output = _pipe()
            result = _create_console(Coord(cols, rows), console_input, console_output, 0, C.byref(self.console))
            if result:
                raise OSError(f"Could not create the Windows pseudoconsole (0x{result & 0xffffffff:08x})")
            self.job = _check(_create_job(None, None))
            limits = ExtendedLimits()
            limits.basic.flags = _KILL_ON_JOB_CLOSE
            _check(_set_job(self.job, _JOB_EXTENDED_LIMITS, C.byref(limits), C.sizeof(limits)))
            self.process = _launch(cwd, self.console, self.job, env)
        except BaseException:
            for handle in (self.input, self.output, self.job):
                if handle:
                    _close(handle)
            if self.console:
                _close_console(self.console)
            raise
        finally:
            for handle in (console_input, console_output):
                if handle:
                    _close(handle)

    def start(self, idle):
        threading.Thread(target=self._watch, args=(idle,), daemon=True, name="windows-terminal-process").start()

    def _watch(self, idle):
        while _wait(self.process, 15_000) == _WAIT_TIMEOUT:
            if idle():
                self.close()
        code = W.DWORD()
        if _exit_code(self.process, C.byref(code)):
            self.code = code.value
        _close(self.process)
        self.finished.set()
        self.close()
        with self.control:
            console, self.console = self.console, None
        # The reader stays active while ConPTY drains its final frame on older Windows 11 builds.
        _close_console(console)
        with self.write_lock:
            _close(self.input)
            self.input = None

    def read(self):
        buffer, count = C.create_string_buffer(65536), W.DWORD()
        if _read_file(self.output, buffer, len(buffer), C.byref(count), None):
            return buffer.raw[:count.value]
        error = C.get_last_error()
        if error in (109, 232):  # Broken pipe or no data after the writer closed.
            return b""
        raise C.WinError(error)

    def finish_reading(self):
        _close(self.output)
        self.close()
        self.finished.wait(5)
        return self.code

    def resize(self, cols, rows):
        with self.control:
            if self.console:
                _resize_console(self.console, Coord(cols, rows))

    def write(self, data):
        with self.write_lock:
            if not self.input:
                raise OSError("The Windows terminal has closed")
            count = W.DWORD()
            _check(_write_file(self.input, C.c_char_p(data), len(data), C.byref(count), None))
            if not count.value:
                raise OSError("No data was sent to the Windows terminal")
            return count.value

    def close(self):
        with self.control:
            if self.job:
                _close(self.job)
                self.job = None
