// The program and its window. A worker thread finds, downloads, checks and starts the package; the window only shows it.
#include "setup.h"
#include <commctrl.h>
#include <objbase.h>
#include <shellapi.h>
#include <stdio.h>
#include <string.h>

#define TITLE L"Orivon Setup"
#define DOWNLOAD_PAGE "https://github.com/OrivonBrowser/orivon-mvp/releases/latest"   // when no list names another

// Where the signed list is, in the order asked. These four addresses can never change: ../README.md section The addresses.
static const char *const LISTS[] = {
  "https://latest.orivon.eth.limo/orivon-setup.txt",
  "https://github.com/OrivonBrowser/orivon-mvp/releases/latest/download/orivon-setup.txt",
  "https://github.com/OrivonBrowser/orivon-mvp/releases/download/windows-setup/orivon-setup.txt",
  "https://orivonstack.com/orivon-setup.txt"
};

enum { BUTTON_AGAIN = 101, BUTTON_PAGE, BUTTON_STORE, BUTTON_HERE, EXIT_FAILED = 2, EXIT_CANCELLED = 1 };
enum { GATEWAY = 0, FIRST_OF_GITHUB = 1, LAST_OF_GITHUB = 2 };   // places in LISTS

Progress g_progress;

typedef struct {
  const wchar_t *arguments;
  BOOL past_smart_app_control;
  Release release;
  uint64_t needed;
  Outcome outcome;
  HANDLE process;
} Job;

static System this_system(void) {
  typedef BOOL (WINAPI *IsWow64Process2Type)(HANDLE, USHORT *, USHORT *);
  typedef LONG (WINAPI *RtlGetVersionType)(OSVERSIONINFOW *);
  System system = { "x86", 0 };
  USHORT process = 0, native = 0;
  OSVERSIONINFOW version = { sizeof version };
  IsWow64Process2Type is_wow64 = (IsWow64Process2Type)(void *)GetProcAddress(GetModuleHandleW(L"kernel32.dll"), "IsWow64Process2");
  RtlGetVersionType get_version = (RtlGetVersionType)(void *)GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "RtlGetVersion");
  if (!is_wow64 || !is_wow64(GetCurrentProcess(), &process, &native)) {
    SYSTEM_INFO info;
    GetNativeSystemInfo(&info);
    native = info.wProcessorArchitecture == PROCESSOR_ARCHITECTURE_AMD64 ? IMAGE_FILE_MACHINE_AMD64 : IMAGE_FILE_MACHINE_I386;
  }
  if (native == IMAGE_FILE_MACHINE_AMD64) system.machine = "x64";
  if (native == IMAGE_FILE_MACHINE_ARM64) system.machine = "arm64";
  if (get_version && get_version(&version) == 0) system.build = version.dwBuildNumber;
  return system;
}

// 1 is on; 2 only watches and 0 is off. Then Windows runs a program only when it is signed or known to Microsoft.
static BOOL smart_app_control_on(void) {
  DWORD state = 0, size = sizeof state;
  return RegGetValueW(HKEY_LOCAL_MACHINE, L"SYSTEM\\CurrentControlSet\\Control\\CI\\Policy", L"VerifiedAndReputablePolicyState",
                      RRF_RT_REG_DWORD, NULL, &state, &size) == ERROR_SUCCESS && state == 1;
}

static GetResult read_list(size_t which, BOOL briefly, const System *system, Release *release) {
  static uint8_t bytes[MAX_LIST_BYTES];
  size_t length;
  GetResult result = http_get_small(LISTS[which], briefly, bytes, sizeof bytes, &length);
  if (result != GET_ENDED) return result;
  if (!list_read(bytes, length, system, release)) { log_line("%s: not a list Orivon signed", LISTS[which]); return GET_REFUSED; }
  log_line("%s: Orivon %s, list %llu", LISTS[which], release->version, (unsigned long long)release->serial);
  return GET_ENDED;
}

static BOOL find_release(const System *system, Release *release) {
  static Release other;
  ULONGLONG started = GetTickCount64();
  for (int round = 0; round < 2; round++) {
    // Where every address is met with silence, a second round is only a longer wait.
    if (round > 0 && GetTickCount64() - started > 45000) break;
    if (round > 0) http_newer();
    for (size_t i = 0; i < COUNT(LISTS); i++) {
      if (g_progress.cancelled) return FALSE;
      if (read_list(i, FALSE, system, release) != GET_ENDED) continue;
      // The gateway may lag behind, or be made to: GitHub is asked too, briefly, and the newer list is the one to follow.
      for (size_t j = FIRST_OF_GITHUB; i == GATEWAY && j <= LAST_OF_GITHUB; j++) {
        GetResult second = read_list(j, TRUE, system, &other);
        if (second == GET_ENDED && other.serial > release->serial) *release = other;
        if (second != GET_REFUSED) break;
      }
      return !g_progress.cancelled;
    }
    for (int wait = 0; wait < 8 && !g_progress.cancelled; wait++) Sleep(250);
  }
  return FALSE;
}

static Outcome do_job(Job *job) {
  System system = this_system();
  log_line("Orivon Setup 1 on Windows build %lu, %s", system.build, system.machine);
  if (!http_open(system.build)) return OUTCOME_NOT_STARTED;
  if (!find_release(&system, &job->release)) return g_progress.cancelled ? OUTCOME_CANCELLED : OUTCOME_NO_LIST;
  EnterCriticalSection(&g_progress.lock);
  strcpy_s(g_progress.version, sizeof g_progress.version, job->release.version);
  LeaveCriticalSection(&g_progress.lock);
  if (!job->release.has_package) return OUTCOME_NOT_FOR_THIS_SYSTEM;
  if (job->release.store[0] && !job->past_smart_app_control && smart_app_control_on()) return OUTCOME_SMART_APP_CONTROL;
  Outcome outcome = package_download(&job->release, &job->needed);
  if (outcome != OUTCOME_STARTED) return outcome;
  if (g_progress.cancelled) return OUTCOME_CANCELLED;
  outcome = package_start(&job->release, job->arguments, &job->process);
  if (outcome == OUTCOME_STARTED && job->process) WaitForInputIdle(job->process, 20000);
  return outcome;
}

static DWORD WINAPI worker(void *parameter) {
  Job *job = parameter;
  HRESULT com = CoInitializeEx(NULL, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
  SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED);   // a computer left alone does not sleep through the download
  job->outcome = do_job(job);
  http_close();
  // What a download that broke off has got stays for "Try again".
  if (job->outcome != OUTCOME_STARTED && job->outcome != OUTCOME_NO_DOWNLOAD && job->outcome != OUTCOME_NO_LIST) package_clean();
  SetThreadExecutionState(ES_CONTINUOUS);
  if (SUCCEEDED(com)) CoUninitialize();
  return 0;
}

static void stage_text(wchar_t *out, size_t chars) {
  unsigned long long done = (unsigned long long)g_progress.done, total = (unsigned long long)g_progress.total;
  char version[32];
  EnterCriticalSection(&g_progress.lock);
  strcpy_s(version, sizeof version, g_progress.version);
  LeaveCriticalSection(&g_progress.lock);
  switch (g_progress.stage) {
    case STAGE_DOWNLOADING:
      swprintf_s(out, chars, L"Downloading Orivon %hs: %llu of %llu MB", version, done / 1000000, (total + 999999) / 1000000);
      break;
    case STAGE_WAITING:
      swprintf_s(out, chars, L"Waiting for the internet connection: %llu of %llu MB so far", done / 1000000, (total + 999999) / 1000000);
      break;
    case STAGE_CHECKING: wcscpy_s(out, chars, L"Checking the download..."); break;
    case STAGE_STARTING: wcscpy_s(out, chars, L"Starting the installer..."); break;
    default: wcscpy_s(out, chars, L"Looking for the newest version..."); break;
  }
}

typedef struct { HANDLE thread; LONG stage; wchar_t text[128]; } Shown;

static HRESULT CALLBACK on_window(HWND window, UINT message, WPARAM wide, LPARAM l, LONG_PTR data) {
  Shown *shown = (Shown *)data;
  wchar_t text[128];
  (void)l;
  if (message == TDN_BUTTON_CLICKED && wide == IDCANCEL) {
    if (WaitForSingleObject(shown->thread, 0) == WAIT_OBJECT_0) return S_OK;
    if (g_progress.stage != STAGE_STARTING) http_cancel();
    return S_FALSE;                      // the timer closes the window once the worker has ended
  }
  if (message != TDN_TIMER && message != TDN_CREATED) return S_OK;
  if (message == TDN_CREATED) {
    g_progress.window = window;
    SendMessageW(window, TDM_SET_PROGRESS_BAR_MARQUEE, TRUE, 0);
  }
  LONG stage = g_progress.stage;
  if (stage != shown->stage) {
    BOOL measured = stage == STAGE_DOWNLOADING || stage == STAGE_WAITING;
    SendMessageW(window, TDM_SET_MARQUEE_PROGRESS_BAR, !measured, 0);
    if (!measured) SendMessageW(window, TDM_SET_PROGRESS_BAR_MARQUEE, TRUE, 0);
    else SendMessageW(window, TDM_SET_PROGRESS_BAR_RANGE, 0, MAKELPARAM(0, 1000));
    SendMessageW(window, TDM_ENABLE_BUTTON, IDCANCEL, stage != STAGE_STARTING);
    shown->stage = stage;
  }
  if ((stage == STAGE_DOWNLOADING || stage == STAGE_WAITING) && g_progress.total > 0) {
    SendMessageW(window, TDM_SET_PROGRESS_BAR_POS, (WPARAM)(g_progress.done * 1000 / g_progress.total), 0);
  }
  stage_text(text, COUNT(text));
  if (wcscmp(text, shown->text) != 0) {
    wcscpy_s(shown->text, COUNT(shown->text), text);
    SendMessageW(window, TDM_SET_ELEMENT_TEXT, TDE_CONTENT, (LPARAM)text);
  }
  if (WaitForSingleObject(shown->thread, 0) == WAIT_OBJECT_0) {
    SendMessageW(window, TDM_ENABLE_BUTTON, IDCANCEL, TRUE);
    SendMessageW(window, TDM_CLICK_BUTTON, IDCANCEL, 0);
  }
  return S_OK;
}

static TASKDIALOGCONFIG window_config(void) {
  TASKDIALOGCONFIG config;
  memset(&config, 0, sizeof config);
  config.cbSize = sizeof config;
  config.hInstance = GetModuleHandleW(NULL);
  config.pszWindowTitle = TITLE;
  config.pszMainIcon = MAKEINTRESOURCEW(1);
  return config;
}

static void show_progress(HANDLE thread) {
  Shown shown = { thread, -1, L"" };
  TASKDIALOGCONFIG config = window_config();
  config.dwFlags = TDF_SHOW_MARQUEE_PROGRESS_BAR | TDF_CALLBACK_TIMER | TDF_CAN_BE_MINIMIZED | TDF_ALLOW_DIALOG_CANCELLATION;
  config.dwCommonButtons = TDCBF_CANCEL_BUTTON;
  config.pszMainInstruction = L"Installing Orivon";
  config.pszContent = L"Looking for the newest version...";
  config.pfCallback = on_window;
  config.lpCallbackData = (LONG_PTR)&shown;
  // Without a window the work still ends: a person who started the program gets Orivon either way.
  if (FAILED(TaskDialogIndirect(&config, NULL, NULL, NULL))) log_line("no window can be shown");
  WaitForSingleObject(thread, INFINITE);
  g_progress.window = NULL;
}

// Says what went wrong. TRUE: try again.
static BOOL show_problem(Job *job) {
  const wchar_t *head, *body;
  wchar_t text[MAX_TEXT + 64], title[MAX_TITLE], details[4600], address[MAX_URL];
  TASKDIALOG_BUTTON buttons[3];
  UINT count = 0;
  int pressed = 0;
  BOOL offer_store = job->release.store[0] != 0, again = TRUE;
  switch (job->outcome) {
    case OUTCOME_NO_LIST:
      head = L"Orivon could not be found";
      body = L"This computer could not reach the addresses Orivon is downloaded from, or something else answered in their place. "
             L"Check the internet connection and the date and time of this computer, then try again.";
      break;
    case OUTCOME_NO_DOWNLOAD:
      head = L"The download did not finish";
      body = L"Check the internet connection and try again.";
      break;
    case OUTCOME_NO_SPACE:
      head = L"There is not enough free space";
      swprintf_s(text, COUNT(text), L"The download needs %llu MB on the drive Windows keeps temporary files on. Free some space and try again.",
                 (unsigned long long)(job->needed / 1000000));
      body = text;
      break;
    case OUTCOME_NOT_FOR_THIS_SYSTEM:
      head = L"Orivon does not run on this Windows";
      if (job->release.title[0] && MultiByteToWideChar(CP_UTF8, 0, job->release.title, -1, title, COUNT(title))) head = title;
      if (!job->release.otherwise[0] || !MultiByteToWideChar(CP_UTF8, 0, job->release.otherwise, -1, text, COUNT(text))) {
        wcscpy_s(text, COUNT(text), L"Orivon needs a newer or a 64-bit Windows.");
      }
      body = text;
      again = offer_store = FALSE;
      break;
    case OUTCOME_SMART_APP_CONTROL:
      head = L"Orivon installs from the Microsoft Store on this computer";
      body = L"Smart App Control is on, and it only lets in programs Microsoft already knows. Orivon in the Microsoft Store is the same browser.";
      again = FALSE;
      break;
    case OUTCOME_BLOCKED:
      head = L"Windows did not let the installer start";
      body = L"An antivirus, Windows or a rule of your organisation stopped it.";
      break;
    case OUTCOME_NO_FOLDER:
      head = L"The download could not be saved";
      body = L"Windows did not let a file be written in its folder for temporary files.";
      break;
    default:
      head = L"The installer did not start";
      body = L"Try again. If it happens again, restart Windows first.";
      break;
  }
  if (offer_store) buttons[count++] = (TASKDIALOG_BUTTON){ BUTTON_STORE, L"Open the &Microsoft Store" };
  if (again) buttons[count++] = (TASKDIALOG_BUTTON){ BUTTON_AGAIN, L"&Try again" };
  if (job->outcome == OUTCOME_SMART_APP_CONTROL) buttons[count++] = (TASKDIALOG_BUTTON){ BUTTON_HERE, L"Try &here anyway" };
  else if (!offer_store) buttons[count++] = (TASKDIALOG_BUTTON){ BUTTON_PAGE, L"Open the download &page" };
  log_tail(details, COUNT(details));

  TASKDIALOGCONFIG config = window_config();
  config.dwFlags = TDF_ALLOW_DIALOG_CANCELLATION | TDF_EXPAND_FOOTER_AREA | TDF_SIZE_TO_CONTENT;
  config.dwCommonButtons = TDCBF_CLOSE_BUTTON;
  config.pszMainInstruction = head;
  config.pszContent = body;
  config.pButtons = buttons;
  config.cButtons = count;
  config.pszExpandedInformation = details;
  if (FAILED(TaskDialogIndirect(&config, &pressed, NULL, NULL))) return FALSE;
  const char *open = pressed == BUTTON_STORE ? job->release.store : job->release.page[0] ? job->release.page : DOWNLOAD_PAGE;
  if ((pressed == BUTTON_PAGE || pressed == BUTTON_STORE) && MultiByteToWideChar(CP_UTF8, 0, open, -1, address, COUNT(address))) {
    ShellExecuteW(NULL, L"open", address, NULL, NULL, SW_SHOWNORMAL);
  }
  if (pressed == BUTTON_HERE) job->past_smart_app_control = TRUE;
  return pressed == BUTTON_AGAIN || pressed == BUTTON_HERE;
}

// The person's own arguments, as typed: the command line after the program's name.
static const wchar_t *own_arguments(void) {
  const wchar_t *at = GetCommandLineW();
  BOOL quoted = FALSE;
  for (; *at && (quoted || (*at != L' ' && *at != L'\t')); at++) if (*at == L'"') quoted = !quoted;
  while (*at == L' ' || *at == L'\t') at++;
  return at;
}

// "/S" as a word of its own, the silent switch of the installers this program starts.
static BOOL asked_silent(const wchar_t *arguments) {
  for (const wchar_t *at = arguments; (at = wcsstr(at, L"/S")) != NULL; at += 2) {
    if ((at == arguments || at[-1] == L' ') && (at[2] == 0 || at[2] == L' ')) return TRUE;
  }
  return FALSE;
}

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE previous, wchar_t *line, int show) {
  static Job job;
  DWORD code = EXIT_FAILED;
  (void)instance; (void)previous; (void)line; (void)show;
  SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32);
  HeapSetInformation(NULL, HeapEnableTerminationOnCorruption, NULL, 0);
  InitializeCriticalSection(&g_progress.lock);
  job.arguments = own_arguments();
  BOOL silent = asked_silent(job.arguments);

  HANDLE only = CreateMutexW(NULL, FALSE, L"Local\\OrivonSetup1");
  if (only && GetLastError() == ERROR_ALREADY_EXISTS) {
    HWND other = silent ? NULL : FindWindowW(L"#32770", TITLE);
    if (other) { ShowWindow(other, SW_RESTORE); SetForegroundWindow(other); return EXIT_CANCELLED; }
  }
  CoInitializeEx(NULL, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
  log_open();
  for (;;) {
    g_progress.cancelled = 0;
    g_progress.stage = STAGE_LOOKING;
    g_progress.done = g_progress.total = 0;
    HANDLE thread = CreateThread(NULL, 0, worker, &job, 0, NULL);
    if (!thread) break;
    if (silent) WaitForSingleObject(thread, INFINITE);
    else show_progress(thread);
    CloseHandle(thread);
    if (job.outcome == OUTCOME_STARTED || job.outcome == OUTCOME_CANCELLED || silent) break;
    if (!show_problem(&job)) break;
  }
  if (job.outcome == OUTCOME_CANCELLED) code = EXIT_CANCELLED;
  if (job.outcome == OUTCOME_STARTED) {
    code = 0;
    if (job.process) {
      WaitForSingleObject(job.process, INFINITE);
      GetExitCodeProcess(job.process, &code);
      CloseHandle(job.process);
    }
    log_line("the installer ended with %lu", code);
  }
  package_clean();
  if (only) CloseHandle(only);
  return (int)code;
}
