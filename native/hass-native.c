// Narrow N-API bridge: no arbitrary libraries, pointers, shell commands or
// signals.
#include <CoreGraphics/CoreGraphics.h>
#include <dlfcn.h>
#include <libproc.h>
#include <node_api.h>
#include <stdlib.h>
#include <unistd.h>

#define CHECK(call)                                                            \
  do {                                                                         \
    if ((call) != napi_ok) {                                                   \
      napi_throw_error(env, NULL, "Native bridge conversion failed");          \
      return NULL;                                                             \
    }                                                                          \
  } while (0)
static napi_value fail(napi_env env, const char *message) {
  napi_throw_error(env, NULL, message);
  return NULL;
}
static napi_value undefined(napi_env env) {
  napi_value value;
  CHECK(napi_get_undefined(env, &value));
  return value;
}
static void *open_login(void) {
  return dlopen("/System/Library/PrivateFrameworks/login.framework/Versions/"
                "Current/login",
                RTLD_NOW | RTLD_LOCAL);
}
static napi_value verify(napi_env env, napi_callback_info info) {
  (void)info;
  void *lib = open_login();
  if (!lib)
    return fail(env, "Cannot load login.framework");
  void *symbol = dlsym(lib, "SACLockScreenImmediate");
  dlclose(lib);
  if (!symbol)
    return fail(env, "SACLockScreenImmediate is unavailable");
  return undefined(env);
}
static napi_value lock_screen(napi_env env, napi_callback_info info) {
  (void)info;
  void *lib = open_login();
  if (!lib)
    return fail(env, "Cannot load login.framework");
  int (*lock)(void) = (int (*)(void))dlsym(lib, "SACLockScreenImmediate");
  if (!lock) {
    dlclose(lib);
    return fail(env, "SACLockScreenImmediate is unavailable");
  }
  int result = lock();
  dlclose(lib);
  if (result != 0)
    return fail(env, "SACLockScreenImmediate failed");
  return undefined(env);
}
static napi_value displays(napi_env env, napi_callback_info info) {
  (void)info;
  uint32_t count = 0;
  if (CGGetOnlineDisplayList(0, NULL, &count) != kCGErrorSuccess ||
      count > 4096)
    return fail(env, "Cannot enumerate online displays");
  CGDirectDisplayID *ids = calloc(count ? count : 1, sizeof(*ids));
  if (!ids)
    return fail(env, "Cannot allocate display list");
  if (CGGetOnlineDisplayList(count, ids, &count) != kCGErrorSuccess) {
    free(ids);
    return fail(env, "Cannot read online displays");
  }
  napi_value result;
  napi_status status = napi_create_array_with_length(env, count, &result);
  for (uint32_t i = 0; status == napi_ok && i < count; i++) {
    napi_value id;
    status = napi_create_uint32(env, ids[i], &id);
    if (status == napi_ok)
      status = napi_set_element(env, result, i, id);
  }
  free(ids);
  CHECK(status);
  return result;
}
static napi_value captured(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value arg, result;
  uint32_t id;
  CHECK(napi_get_cb_info(env, info, &argc, &arg, NULL, NULL));
  if (argc != 1)
    return fail(env, "Expected display ID");
  CHECK(napi_get_value_uint32(env, arg, &id));
  CHECK(napi_get_boolean(env, CGDisplayIsCaptured(id), &result));
  return result;
}
static napi_value snapshot(napi_env env, int32_t pid) {
  if (pid <= 1)
    return undefined(env);
  struct proc_bsdinfo info;
  char path[PROC_PIDPATHINFO_MAXSIZE];
  if (proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, sizeof(info)) !=
          (int)sizeof(info) ||
      proc_pidpath(pid, path, sizeof(path)) <= 0)
    return undefined(env);
  path[sizeof(path) - 1] = '\0';
  napi_value result, start, value;
  CHECK(napi_create_object(env, &result));
  CHECK(napi_create_int32(env, pid, &value));
  CHECK(napi_set_named_property(env, result, "pid", value));
  CHECK(napi_create_uint32(env, info.pbi_uid, &value));
  CHECK(napi_set_named_property(env, result, "uid", value));
  CHECK(napi_create_string_utf8(env, path, NAPI_AUTO_LENGTH, &value));
  CHECK(napi_set_named_property(env, result, "executablePath", value));
  CHECK(napi_create_object(env, &start));
  CHECK(napi_create_bigint_uint64(env, info.pbi_start_tvsec, &value));
  CHECK(napi_set_named_property(env, start, "seconds", value));
  CHECK(napi_create_bigint_uint64(env, info.pbi_start_tvusec, &value));
  CHECK(napi_set_named_property(env, start, "microseconds", value));
  CHECK(napi_set_named_property(env, result, "startTime", start));
  return result;
}
static napi_value get_process(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value arg;
  double pid;
  CHECK(napi_get_cb_info(env, info, &argc, &arg, NULL, NULL));
  if (argc != 1)
    return fail(env, "Expected PID");
  CHECK(napi_get_value_double(env, arg, &pid));
  if (!(pid > 1 && pid <= INT32_MAX) || (double)(int32_t)pid != pid)
    return undefined(env);
  return snapshot(env, (int32_t)pid);
}
static napi_value list_processes(napi_env env, napi_callback_info info) {
  (void)info;
  int count = proc_listallpids(NULL, 0);
  if (count <= 0 || count > 1000000)
    return fail(env, "Cannot size process list");
  int capacity = count + 1024;
  pid_t *pids = calloc((size_t)capacity, sizeof(*pids));
  if (!pids)
    return fail(env, "Cannot allocate process list");
  count = proc_listallpids(pids, capacity * (int)sizeof(*pids));
  if (count <= 0 || count >= capacity) {
    free(pids);
    return fail(env, "Cannot read complete process list");
  }
  napi_value result;
  napi_status status = napi_create_array(env, &result);
  uint32_t output = 0;
  for (int i = 0; status == napi_ok && i < count; i++) {
    napi_value value = snapshot(env, pids[i]);
    if (!value) {
      free(pids);
      return NULL;
    }
    napi_valuetype type;
    status = napi_typeof(env, value, &type);
    if (status == napi_ok && type != napi_undefined)
      status = napi_set_element(env, result, output++, value);
  }
  free(pids);
  CHECK(status);
  return result;
}
NAPI_MODULE_INIT() {
  napi_property_descriptor properties[] = {
      {"verifySupport", NULL, verify, NULL, NULL, NULL, napi_default, NULL},
      {"lockScreen", NULL, lock_screen, NULL, NULL, NULL, napi_default, NULL},
      {"onlineDisplays", NULL, displays, NULL, NULL, NULL, napi_default, NULL},
      {"isDisplayCaptured", NULL, captured, NULL, NULL, NULL, napi_default,
       NULL},
      {"getProcess", NULL, get_process, NULL, NULL, NULL, napi_default, NULL},
      {"listProcesses", NULL, list_processes, NULL, NULL, NULL, napi_default,
       NULL},
  };
  CHECK(napi_define_properties(
      env, exports, sizeof(properties) / sizeof(properties[0]), properties));
  return exports;
}
