// Optisense ships one self-contained HTML document as a Win32 resource.
// Use the system browser in app mode so there is no local server or daemon.
#define UNICODE
#define _UNICODE
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <shlobj.h>
#include <shlwapi.h>
#include <strsafe.h>

static int report_error(const WCHAR *message) {
    MessageBoxW(NULL, message, L"Optisense", MB_OK | MB_ICONERROR);
    return 1;
}

static BOOL find_edge(WCHAR path[MAX_PATH]) {
    // Use fixed installation locations, never the current directory or PATH.
    const int locations[] = {CSIDL_PROGRAM_FILESX86, CSIDL_PROGRAM_FILES, CSIDL_LOCAL_APPDATA};
    for (size_t i = 0; i < ARRAYSIZE(locations); ++i) {
        if (SHGetFolderPathW(NULL, locations[i], NULL, SHGFP_TYPE_CURRENT, path) == S_OK &&
            SUCCEEDED(StringCchCatW(path, MAX_PATH, L"\\Microsoft\\Edge\\Application\\msedge.exe"))) {
            DWORD attrs = GetFileAttributesW(path);
            if (attrs != INVALID_FILE_ATTRIBUTES && !(attrs & FILE_ATTRIBUTE_DIRECTORY)) {
                return TRUE;
            }
        }
    }
    return FALSE;
}

static BOOL save_app(HINSTANCE instance, const WCHAR *directory, const WCHAR *page) {
    HRSRC resource = FindResourceW(instance, MAKEINTRESOURCEW(101), RT_RCDATA);
    if (!resource) return FALSE;
    DWORD size = SizeofResource(instance, resource);
    HGLOBAL loaded = LoadResource(instance, resource);
    const void *data = loaded ? LockResource(loaded) : NULL;
    if (!size || !data) return FALSE;

    // A stable path preserves localStorage between launches and upgrades.
    // Publish only complete writes, even if opening an update fails.
    WCHAR temp[MAX_PATH];
    if (!GetTempFileNameW(directory, L"opt", 0, temp)) return FALSE;
    HANDLE file = CreateFileW(temp, GENERIC_WRITE, 0, NULL, TRUNCATE_EXISTING,
                              FILE_ATTRIBUTE_NORMAL, NULL);
    if (file != INVALID_HANDLE_VALUE) {
        DWORD written = 0;
        BOOL ok = WriteFile(file, data, size, &written, NULL) && written == size;
        if (CloseHandle(file) && ok &&
            MoveFileExW(temp, page, MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
            return TRUE;
        }
    }
    DeleteFileW(temp);
    return FALSE;
}

int WINAPI WinMain(HINSTANCE instance, HINSTANCE previous, LPSTR args, int show) {
    (void)previous;
    (void)args;
    (void)show;

    WCHAR edge[MAX_PATH], dir[MAX_PATH], page[MAX_PATH];
    if (!find_edge(edge)) {
        return report_error(L"Optisense requires Microsoft Edge. Install or repair Edge and try again.");
    }
    if (SHGetFolderPathW(NULL, CSIDL_LOCAL_APPDATA, NULL, SHGFP_TYPE_CURRENT, dir) != S_OK ||
        FAILED(StringCchCatW(dir, MAX_PATH, L"\\Optisense")) ||
        FAILED(StringCchPrintfW(page, MAX_PATH, L"%ls\\index.html", dir)) ||
        (!CreateDirectoryW(dir, NULL) && GetLastError() != ERROR_ALREADY_EXISTS) ||
        !save_app(instance, dir, page)) {
        return report_error(L"Could not save the dashboard to your local Optisense folder. Check free space and permissions.");
    }

    WCHAR url[4096], command[5120];
    DWORD capacity = ARRAYSIZE(url);
    if (FAILED(UrlCreateFromPathW(page, url, &capacity, 0)) ||
        FAILED(StringCchPrintfW(command, ARRAYSIZE(command),
            L"\"%ls\" --app=\"%ls\" --user-data-dir=\"%ls\\Profile\" "
            L"--window-size=1400,900 --no-first-run --no-default-browser-check --disable-background-mode",
            edge, url, dir))) {
        return report_error(L"Could not create the local dashboard address.");
    }

    STARTUPINFOW start = {0};
    PROCESS_INFORMATION process;
    start.cb = sizeof(start);
    if (!CreateProcessW(edge, command, NULL, NULL, FALSE, 0, NULL, dir, &start, &process)) {
        return report_error(L"Could not open Microsoft Edge. Check your browser installation.");
    }
    CloseHandle(process.hThread);
    CloseHandle(process.hProcess);
    return 0;
}
