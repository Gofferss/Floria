"""Чем занят компьютер: игра на весь экран, свободная видеопамять, чужие программы."""
import ctypes, sys
from ctypes import wintypes

user32, kernel32, shell32 = ctypes.windll.user32, ctypes.windll.kernel32, ctypes.windll.shell32
user32.GetForegroundWindow.restype = wintypes.HWND
user32.MonitorFromWindow.restype = wintypes.HMONITOR
user32.MonitorFromWindow.argtypes = [wintypes.HWND, wintypes.DWORD]
user32.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
kernel32.OpenProcess.restype = wintypes.HANDLE
kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
kernel32.QueryFullProcessImageNameW.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD)]
kernel32.CreateToolhelp32Snapshot.restype = wintypes.HANDLE

# На весь экран бывают не только игры: видео и браузер рисовать не мешают.
NOT_GAMES = {"explorer.exe", "chrome.exe", "msedge.exe", "firefox.exe", "browser.exe", "anty.exe", "claude.exe", "telegram.exe", "vlc.exe",
             "mpc-hc64.exe", "mpc-be64.exe", "potplayermini64.exe", "lockapp.exe", "applicationframehost.exe", "searchhost.exe", "code.exe",
             "wallpaper32.exe", "wallpaper64.exe", "webwallpaper64.exe", "shellhost.exe"}


class MonitorInfo(ctypes.Structure):
    _fields_ = [("cbSize", wintypes.DWORD), ("rcMonitor", wintypes.RECT), ("rcWork", wintypes.RECT), ("dwFlags", wintypes.DWORD)]


class ProcessEntry(ctypes.Structure):
    _fields_ = [("dwSize", wintypes.DWORD), ("cntUsage", wintypes.DWORD), ("th32ProcessID", wintypes.DWORD), ("th32DefaultHeapID", ctypes.c_size_t),
                ("th32ModuleID", wintypes.DWORD), ("cntThreads", wintypes.DWORD), ("th32ParentProcessID", wintypes.DWORD),
                ("pcPriClassBase", wintypes.LONG), ("dwFlags", wintypes.DWORD), ("szExeFile", wintypes.WCHAR * 260)]


class Memory(ctypes.Structure):
    _fields_ = [("total", ctypes.c_ulonglong), ("free", ctypes.c_ulonglong), ("used", ctypes.c_ulonglong)]


user32.GetMonitorInfoW.argtypes = [wintypes.HMONITOR, ctypes.POINTER(MonitorInfo)]
kernel32.Process32FirstW.argtypes = kernel32.Process32NextW.argtypes = [wintypes.HANDLE, ctypes.POINTER(ProcessEntry)]


def process_path(pid):
    handle = kernel32.OpenProcess(0x1000, False, pid)
    if not handle:
        return None
    try:
        size, buf = wintypes.DWORD(1024), ctypes.create_unicode_buffer(1024)
        return buf.value if kernel32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(size)) else None
    finally:
        kernel32.CloseHandle(handle)


def processes():
    """{номер: имя}. Из общего списка, а не из самой программы: игры с античитом свой путь не отдают."""
    snap, entry, names = kernel32.CreateToolhelp32Snapshot(2, 0), ProcessEntry(), {}
    entry.dwSize = ctypes.sizeof(ProcessEntry)
    ok = kernel32.Process32FirstW(snap, ctypes.byref(entry))
    while ok:
        names[entry.th32ProcessID] = entry.szExeFile.lower()
        ok = kernel32.Process32NextW(snap, ctypes.byref(entry))
    kernel32.CloseHandle(snap)
    return names


def fullscreen_program(running):
    """Имя программы, закрывшей весь монитор вместе с панелью задач, или None."""
    window = user32.GetForegroundWindow()
    if not window:
        return None
    rect, info = wintypes.RECT(), MonitorInfo()
    info.cbSize = ctypes.sizeof(MonitorInfo)
    if not user32.GetWindowRect(window, ctypes.byref(rect)) or not user32.GetMonitorInfoW(user32.MonitorFromWindow(window, 2), ctypes.byref(info)):
        return None
    m = info.rcMonitor
    if rect.left > m.left or rect.top > m.top or rect.right < m.right or rect.bottom < m.bottom:
        return None
    pid = wintypes.DWORD()
    user32.GetWindowThreadProcessId(window, ctypes.byref(pid))
    name = running.get(pid.value)
    return name if name and name not in NOT_GAMES else None


def free_video_memory_mb():
    """Свободная память видеокарты; None — узнать не удалось."""
    try:
        nvml = ctypes.CDLL("nvml.dll")
        if nvml.nvmlInit_v2():
            return None
        card, memory = ctypes.c_void_p(), Memory()
        if nvml.nvmlDeviceGetHandleByIndex_v2(0, ctypes.byref(card)) or nvml.nvmlDeviceGetMemoryInfo(card, ctypes.byref(memory)):
            return None
        return memory.free // 1048576
    except OSError:
        return None


def busy_reason(games, need_mb):
    """Почему сейчас не рисуем. need_mb=None — ИИ уже в памяти, её не проверяем."""
    running = processes()
    for game in games:
        if any(name.startswith(game.lower()) for name in running.values()):
            return f"запущена игра {game}"
    full = fullscreen_program(running)
    if full:
        return f"на весь экран открыта {full}"
    if need_mb:
        free = free_video_memory_mb()
        if free is not None and free < need_mb:
            return f"свободно {free} МБ видеопамяти из нужных {need_mb}"
    return None


if __name__ == "__main__":
    print("Рисовать мешает:", busy_reason(sys.argv[1:], 6500) or "ничего", "| свободно видеопамяти, МБ:", free_video_memory_mb())
