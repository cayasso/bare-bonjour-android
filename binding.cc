#include <assert.h>
#include <bare.h>
#include <jni.h>
#include <jnitl.h>
#include <jnitl/std.h>
#include <js.h>
#include <jstl.h>
#include <jstl/std.h>
#include <uv.h>

#include <mutex>
#include <tuple>
#include <unordered_map>

// jnitl reads a String[] but cannot yet receive one as a native argument
template <>
struct java_type_info_t<java_array_t<std::string>> {
  using type = jobject;

  static constexpr java_string_literal_t signature = "[" + java_type_info_t<std::string>::signature;

  static auto
  unmarshall(JNIEnv *env, jobject value) {
    return java_array_t<std::string>(env, reinterpret_cast<jobjectArray>(value));
  }
};

// java.lang
using j_object_t = java_object_t<"java/lang/Object">;
using j_throwable_t = java_object_t<"java/lang/Throwable">;

// android.app
using j_application_t = java_object_t<"android/app/Application">;

// android.content
using j_context_t = java_object_t<"android/content/Context">;

// android.net.wifi
using j_wifi_manager_t = java_object_t<"android/net/wifi/WifiManager">;
using j_multicast_lock_t = java_object_t<"android/net/wifi/WifiManager$MulticastLock">;

// to.holepunch.bare.bonjour
using j_hp_nsd_task_t = java_object_t<"to/holepunch/bare/bonjour/NsdTask">;
using j_hp_advertiser_t = java_object_t<"to/holepunch/bare/bonjour/Advertiser">;
using j_hp_browser_t = java_object_t<"to/holepunch/bare/bonjour/Browser">;

static uv_once_t bare_bonjour_android__init_guard = UV_ONCE_INIT;

static java_vm_t bare_bonjour_android_jvm_;

static inline java_vm_t &
bare_bonjour_android_jvm() {
  assert(bare_bonjour_android_jvm_ != nullptr);

  return bare_bonjour_android_jvm_;
}

static inline java_class_loader_t
bare_bonjour_android_get_class_loader(JNIEnv *env) {
  auto thread = java_thread_t::current_thread(env);
  return thread.get_context_class_loader();
}

static inline j_context_t
bare_bonjour_android_get_context(JNIEnv *env) {
  auto cls = java_class_t<"android/app/ActivityThread">(env);
  auto current_app = cls.get_static_method<j_application_t()>("currentApplication");
  return j_context_t(env, current_app());
}

static inline j_object_t
bare_bonjour_android_get_system_service(JNIEnv *env, j_context_t context, const char *name) {
  auto get_system_service = context.get_class().get_method<j_object_t(std::string)>("getSystemService");
  return get_system_service(context, std::string(name));
}

static inline bool
bare_bonjour_android_check_exception(JNIEnv *env) {
  if (env->ExceptionCheck()) {
    env->ExceptionClear();
    return true;
  }
  return false;
}

static inline std::string
bare_bonjour_android_take_exception(JNIEnv *env) {
  auto error = j_throwable_t(env, env->ExceptionOccurred());

  env->ExceptionClear();

  return error.get_class().get_method<std::string()>("toString")(error);
}

[[noreturn]] static inline void
bare_bonjour_android_throw_error(js_env_t *env, const char *message, const char *code) {
  int err = js_throw_error(env, code, message);
  assert(err == 0);

  throw static_cast<int>(js_pending_exception);
}

// Adapted from bare-wifi-android 0.1.5, held while any advertiser or browser runs
static java_global_ref_t<j_multicast_lock_t> bare_bonjour_android_multicast_lock;
static std::mutex bare_bonjour_android_multicast_mutex;
static size_t bare_bonjour_android_multicast_refs = 0;

static void
bare_bonjour_android_acquire_multicast_lock(JNIEnv *env) {
  if (!bare_bonjour_android_multicast_lock) return;

  std::lock_guard<std::mutex> lock(bare_bonjour_android_multicast_mutex);

  if (bare_bonjour_android_multicast_refs++ > 0) return;

  bare_bonjour_android_multicast_lock.get_class().get_method<void()>("acquire")(bare_bonjour_android_multicast_lock);
  bare_bonjour_android_check_exception(env); // throws without CHANGE_WIFI_MULTICAST_STATE
}

static void
bare_bonjour_android_release_multicast_lock(JNIEnv *env) {
  if (!bare_bonjour_android_multicast_lock) return;

  std::lock_guard<std::mutex> lock(bare_bonjour_android_multicast_mutex);

  if (--bare_bonjour_android_multicast_refs > 0) return;

  bare_bonjour_android_multicast_lock.get_class().get_method<void()>("release")(bare_bonjour_android_multicast_lock);
  bare_bonjour_android_check_exception(env);
}

struct bare_bonjour_android_t {
  js_env_t *env;
  js_ref_t *ctx;

  js_threadsafe_function_t *tsfn_fail;
  js_threadsafe_function_t *tsfn_register;
  js_threadsafe_function_t *tsfn_found;
  js_threadsafe_function_t *tsfn_up;
  js_threadsafe_function_t *tsfn_down;

  java_global_ref_t<j_hp_nsd_task_t> task;

  // Stable id handed to the Java callbacks, resolved against the registry.
  uint64_t id;

  js_deferred_teardown_t *teardown;
};

using bare_bonjour_android_fail_t = std::tuple<int32_t>;

using bare_bonjour_android_name_t = std::tuple<std::string>;

using bare_bonjour_android_up_t = std::tuple<std::string, std::vector<std::string>, int32_t, std::vector<std::string>, std::vector<std::string>>;

// Registry of live handles. Callbacks hold the mutex while dispatching and
// destroy erases under it, so no event is queued for a freed handle.
static std::mutex bare_bonjour_android_handles_mutex;
static std::unordered_map<uint64_t, bare_bonjour_android_t *> bare_bonjour_android_handles;
static uint64_t bare_bonjour_android_next_id = 1;

template <typename... A>
static void
bare_bonjour_android__on_call(
  js_env_t *env,
  js_function_t<void, js_receiver_t, A...> function,
  bare_bonjour_android_t *handle,
  std::tuple<A...> *args
) {
  int err;

  // Events still queued at destroy arrive without an env, once the handle is gone
  if (env == nullptr) {
    delete args;
    return;
  }

  js_handle_scope_t *scope;
  err = js_open_handle_scope(env, &scope);
  assert(err == 0);

  js_value_t *receiver;
  err = js_get_reference_value(env, handle->ctx, &receiver);
  assert(err == 0);

  std::apply(
    [&](auto &...args) {
      err = js_call_function(env, function, js_receiver_t(receiver), args...);
    },
    *args
  );
  assert(err == 0);

  delete args;

  err = js_close_handle_scope(env, scope);
  assert(err == 0);
}

template <typename T>
static void
bare_bonjour_android__dispatch(long id, js_threadsafe_function_t *bare_bonjour_android_t::*tsfn, T *args) {
  std::lock_guard<std::mutex> lock(bare_bonjour_android_handles_mutex);

  auto it = bare_bonjour_android_handles.find(static_cast<uint64_t>(id));

  if (it == bare_bonjour_android_handles.end()) {
    delete args;
    return;
  }

  js_call_threadsafe_function(it->second->*tsfn, args);
}

static void
bare_bonjour_android_on_fail(java_env_t env, j_hp_nsd_task_t self, long id, int error_code) {
  bare_bonjour_android__dispatch(id, &bare_bonjour_android_t::tsfn_fail, new bare_bonjour_android_fail_t(error_code));
}

static void
bare_bonjour_android_on_register(java_env_t env, j_hp_advertiser_t self, long id, std::string name) {
  bare_bonjour_android__dispatch(id, &bare_bonjour_android_t::tsfn_register, new bare_bonjour_android_name_t(std::move(name)));
}

static void
bare_bonjour_android_on_found(java_env_t env, j_hp_browser_t self, long id, std::string name) {
  bare_bonjour_android__dispatch(id, &bare_bonjour_android_t::tsfn_found, new bare_bonjour_android_name_t(std::move(name)));
}

static std::vector<std::string>
bare_bonjour_android__to_vector(java_array_t<std::string> array) {
  std::vector<std::string> result;

  for (int i = 0, n = array.size(); i < n; i++) {
    result.push_back(array.get(i));
  }

  return result;
}

static void
bare_bonjour_android_on_up(
  java_env_t env,
  j_hp_browser_t self,
  long id,
  std::string name,
  java_array_t<std::string> addresses,
  int port,
  java_array_t<std::string> keys,
  java_array_t<std::string> values
) {
  auto *args = new bare_bonjour_android_up_t(
    std::move(name),
    bare_bonjour_android__to_vector(addresses),
    port,
    bare_bonjour_android__to_vector(keys),
    bare_bonjour_android__to_vector(values)
  );

  bare_bonjour_android__dispatch(id, &bare_bonjour_android_t::tsfn_up, args);
}

static void
bare_bonjour_android_on_down(java_env_t env, j_hp_browser_t self, long id, std::string name) {
  bare_bonjour_android__dispatch(id, &bare_bonjour_android_t::tsfn_down, new bare_bonjour_android_name_t(std::move(name)));
}

static uint64_t
bare_bonjour_android__next_id() {
  std::lock_guard<std::mutex> lock(bare_bonjour_android_handles_mutex);
  return bare_bonjour_android_next_id++;
}

static void
bare_bonjour_android__check(js_env_t *env, JNIEnv *jenv, j_context_t context) {
  auto cls = bare_bonjour_android_get_class_loader(jenv).load_class<"to/holepunch/bare/bonjour/NsdTask">();
  auto has_local_network_access = cls.get_static_method<bool(j_context_t)>("hasLocalNetworkAccess");

  if (!has_local_network_access(context)) {
    bare_bonjour_android_throw_error(env, "Local network access was denied", "LOCAL_NETWORK_DENIED");
  }

  if (static_cast<jobject>(bare_bonjour_android_get_system_service(jenv, context, "servicediscovery")) == nullptr) {
    bare_bonjour_android_throw_error(env, "The system has no NSD service", "SERVICE_UNAVAILABLE");
  }
}

static bare_bonjour_android_t *
bare_bonjour_android__create(js_env_t *env, uint64_t id, js_object_t ctx, js_function_t<void, js_receiver_t, int32_t> on_fail) {
  int err;

  auto *handle = new bare_bonjour_android_t();
  handle->env = env;
  handle->id = id;

  err = js_create_reference(env, static_cast<js_value_t *>(ctx), 1, &handle->ctx);
  assert(err == 0);

  err = js_create_threadsafe_function<bare_bonjour_android__on_call<int32_t>, bare_bonjour_android_t, bare_bonjour_android_fail_t>(env, on_fail, 0, 1, handle, handle->tsfn_fail);
  assert(err == 0);

  return handle;
}

static void
bare_bonjour_android__release(bare_bonjour_android_t *handle) {
  int err;

  {
    std::lock_guard<std::mutex> lock(bare_bonjour_android_handles_mutex);
    bare_bonjour_android_handles.erase(handle->id);
  }

  auto jenv = bare_bonjour_android_jvm().get_env().value();

  handle->task.get_class().get_method<void()>("stop")(handle->task);
  bare_bonjour_android_check_exception(jenv);

  bare_bonjour_android_release_multicast_lock(jenv);

  err = js_delete_reference(handle->env, handle->ctx);
  assert(err == 0);

  js_release_threadsafe_function(handle->tsfn_fail, js_threadsafe_function_abort);

  if (handle->tsfn_register) js_release_threadsafe_function(handle->tsfn_register, js_threadsafe_function_abort);
  if (handle->tsfn_found) js_release_threadsafe_function(handle->tsfn_found, js_threadsafe_function_abort);
  if (handle->tsfn_up) js_release_threadsafe_function(handle->tsfn_up, js_threadsafe_function_abort);
  if (handle->tsfn_down) js_release_threadsafe_function(handle->tsfn_down, js_threadsafe_function_abort);

  delete handle;
}

static void
bare_bonjour_android__on_teardown(js_deferred_teardown_t *teardown, void *data);

static js_external_t<bare_bonjour_android_t>
bare_bonjour_android__start(js_env_t *env, JNIEnv *jenv, bare_bonjour_android_t *handle, j_hp_nsd_task_t task, const char *code) {
  int err;

  handle->task = java_global_ref_t<j_hp_nsd_task_t>(jenv, task);

  {
    std::lock_guard<std::mutex> lock(bare_bonjour_android_handles_mutex);
    bare_bonjour_android_handles.emplace(handle->id, handle);
  }

  bare_bonjour_android_acquire_multicast_lock(jenv);

  task.get_class().get_method<void()>("start")(task);

  // Throws without ACCESS_NETWORK_STATE
  if (jenv->ExceptionCheck()) {
    auto message = bare_bonjour_android_take_exception(jenv);

    bare_bonjour_android__release(handle);

    bare_bonjour_android_throw_error(env, message.c_str(), code);
  }

  err = js_add_deferred_teardown_callback(env, bare_bonjour_android__on_teardown, (void *) handle, &handle->teardown);
  assert(err == 0);

  js_external_t<bare_bonjour_android_t> result;
  err = js_create_external(env, handle, result);
  assert(err == 0);

  return result;
}

static js_external_t<bare_bonjour_android_t>
bare_bonjour_android_advertiser_init(
  js_env_t *env,
  js_object_t ctx,
  js_function_t<void, js_receiver_t, std::string> on_register,
  js_function_t<void, js_receiver_t, int32_t> on_fail,
  std::string type,
  std::string name,
  int32_t port,
  std::vector<std::string> keys,
  std::vector<std::string> values
) {
  int err;

  auto jenv = bare_bonjour_android_jvm().get_env().value();
  auto context = bare_bonjour_android_get_context(jenv);

  auto id = bare_bonjour_android__next_id();

  auto cls = bare_bonjour_android_get_class_loader(jenv).load_class<"to/holepunch/bare/bonjour/Advertiser">();
  auto advertiser = cls(static_cast<long>(id), context, type, name, static_cast<int>(port));

  auto set_attribute = advertiser.get_class().get_method<void(std::string, std::string)>("setAttribute");

  for (size_t i = 0; i < keys.size(); i++) {
    set_attribute(advertiser, keys[i], values[i]);

    // Android caps the whole record at 1300 bytes
    if (static_cast<JNIEnv *>(jenv)->ExceptionCheck()) {
      bare_bonjour_android_throw_error(env, bare_bonjour_android_take_exception(jenv).c_str(), "INVALID_TXT");
    }
  }

  bare_bonjour_android__check(env, jenv, context);

  auto *handle = bare_bonjour_android__create(env, id, ctx, on_fail);

  err = js_create_threadsafe_function<bare_bonjour_android__on_call<std::string>, bare_bonjour_android_t, bare_bonjour_android_name_t>(env, on_register, 0, 1, handle, handle->tsfn_register);
  assert(err == 0);

  return bare_bonjour_android__start(env, jenv, handle, j_hp_nsd_task_t(jenv, advertiser), "ADVERTISE_FAILED");
}

static js_external_t<bare_bonjour_android_t>
bare_bonjour_android_browser_init(
  js_env_t *env,
  js_object_t ctx,
  js_function_t<void, js_receiver_t, std::string, std::vector<std::string>, int32_t, std::vector<std::string>, std::vector<std::string>> on_up,
  js_function_t<void, js_receiver_t, std::string> on_down,
  js_function_t<void, js_receiver_t, int32_t> on_fail,
  js_function_t<void, js_receiver_t, std::string> on_found,
  std::string type,
  bool filter
) {
  int err;

  auto jenv = bare_bonjour_android_jvm().get_env().value();
  auto context = bare_bonjour_android_get_context(jenv);

  bare_bonjour_android__check(env, jenv, context);

  auto *handle = bare_bonjour_android__create(env, bare_bonjour_android__next_id(), ctx, on_fail);

  err = js_create_threadsafe_function<bare_bonjour_android__on_call<std::string, std::vector<std::string>, int32_t, std::vector<std::string>, std::vector<std::string>>, bare_bonjour_android_t, bare_bonjour_android_up_t>(env, on_up, 0, 1, handle, handle->tsfn_up);
  assert(err == 0);

  err = js_create_threadsafe_function<bare_bonjour_android__on_call<std::string>, bare_bonjour_android_t, bare_bonjour_android_name_t>(env, on_down, 0, 1, handle, handle->tsfn_down);
  assert(err == 0);

  err = js_create_threadsafe_function<bare_bonjour_android__on_call<std::string>, bare_bonjour_android_t, bare_bonjour_android_name_t>(env, on_found, 0, 1, handle, handle->tsfn_found);
  assert(err == 0);

  auto cls = bare_bonjour_android_get_class_loader(jenv).load_class<"to/holepunch/bare/bonjour/Browser">();
  auto browser = cls(static_cast<long>(handle->id), context, type, filter);

  return bare_bonjour_android__start(env, jenv, handle, j_hp_nsd_task_t(jenv, browser), "BROWSE_FAILED");
}

static void
bare_bonjour_android_browser_found(js_env_t *env, bare_bonjour_android_t *handle, std::string name, bool keep) {
  auto jenv = bare_bonjour_android_jvm().get_env().value();

  handle->task.get_class().get_method<void(std::string, bool)>("found")(handle->task, name, keep);
  bare_bonjour_android_check_exception(jenv);
}

static void
bare_bonjour_android_destroy(js_env_t *env, bare_bonjour_android_t *handle) {
  int err = js_finish_deferred_teardown_callback(handle->teardown);
  assert(err == 0);

  bare_bonjour_android__release(handle);
}

static void
bare_bonjour_android__on_teardown(js_deferred_teardown_t *teardown, void *data) {
  bare_bonjour_android_destroy(nullptr, static_cast<bare_bonjour_android_t *>(data));
}

static void
bare_bonjour_android__on_init(void) {
  int err;

  JavaVM *jvm = nullptr;
  err = bare_context_get("bare.android.jvm.v1", reinterpret_cast<void **>(&jvm));
  assert(err == 0);
  assert(jvm != nullptr);

  bare_bonjour_android_jvm_ = java_vm_t(jvm);

  auto jenv = bare_bonjour_android_jvm().get_env().value();
  auto loader = bare_bonjour_android_get_class_loader(jenv);

  {
    auto cls = loader.load_class<"to/holepunch/bare/bonjour/NsdTask">();
    cls.register_natives(
      java_native_method_t<bare_bonjour_android_on_fail>("nativeOnFail")
    );
  }

  {
    auto cls = loader.load_class<"to/holepunch/bare/bonjour/Advertiser">();
    cls.register_natives(
      java_native_method_t<bare_bonjour_android_on_register>("nativeOnRegister")
    );
  }

  {
    auto cls = loader.load_class<"to/holepunch/bare/bonjour/Browser">();
    cls.register_natives(
      java_native_method_t<bare_bonjour_android_on_found>("nativeOnFound"),
      java_native_method_t<bare_bonjour_android_on_up>("nativeOnUp"),
      java_native_method_t<bare_bonjour_android_on_down>("nativeOnDown")
    );
  }

  // From API 33 extension 7 Android manages multicast itself
  auto version = java_class_t<"android/os/Build$VERSION">(jenv);

  if (version.get_static_field<int>("SDK_INT").get() >= 33) {
    auto extensions = java_class_t<"android/os/ext/SdkExtensions">(jenv);
    auto get_extension_version = extensions.get_static_method<int(int)>("getExtensionVersion");

    if (get_extension_version(33) >= 7) return;
  }

  auto context = bare_bonjour_android_get_context(jenv);
  auto wifi_manager = j_wifi_manager_t(jenv, bare_bonjour_android_get_system_service(jenv, context, "wifi"));

  auto create_multicast_lock = wifi_manager.get_class().get_method<j_multicast_lock_t(std::string)>("createMulticastLock");
  auto multicast_lock = create_multicast_lock(wifi_manager, std::string("bare-bonjour"));

  multicast_lock.get_class().get_method<void(bool)>("setReferenceCounted")(multicast_lock, false);

  bare_bonjour_android_multicast_lock = java_global_ref_t<j_multicast_lock_t>(jenv, multicast_lock);
}

static js_value_t *
bare_bonjour_android_exports(js_env_t *env, js_value_t *exports) {
  int err;

  uv_once(&bare_bonjour_android__init_guard, bare_bonjour_android__on_init);

#define V(name, fn) \
  { \
    err = js_set_property<fn>(env, exports, name); \
    assert(err == 0); \
  }

  V("advertiserInit", bare_bonjour_android_advertiser_init)
  V("browserInit", bare_bonjour_android_browser_init)
  V("browserFound", bare_bonjour_android_browser_found)
  V("destroy", bare_bonjour_android_destroy)
#undef V

  return exports;
}

BARE_MODULE(bare_bonjour_android, bare_bonjour_android_exports)
