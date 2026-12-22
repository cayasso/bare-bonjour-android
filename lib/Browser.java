package to.holepunch.bare.bonjour;

import android.content.Context;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.os.Build;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

public final class Browser extends NsdTask {
  // From API 34 a resolve can be stopped, and it goes on watching the service
  private static final boolean WATCH = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE;

  // Per browser. Before API 34 the app resolves one name at a time, so
  // browsers take turns
  private static final int MAX_RESOLVING = 4;
  private static final int MAX_SERVICES = 64;

  private static final Object lock = new Object();

  // The next to take the app's one resolve comes first
  private static final ArrayList<Discovery> discoveries = new ArrayList<>();

  private static int busy = 0;

  private final String type;
  private final boolean filter;
  private Discovery discovery = null;

  public Browser(long nativeId, Context context, String type, boolean filter) {
    super(nativeId, context);

    this.type = type;
    this.filter = filter;
  }

  @Override
  void
  begin() {
    discovery = new Discovery();

    synchronized (lock) {
      discoveries.add(0, discovery);
    }

    manager.discoverServices(type, NsdManager.PROTOCOL_DNS_SD, discovery);
  }

  @Override
  void
  end() {
    discovery.close();
  }

  public synchronized void
  found(String name, boolean keep) {
    if (discovery != null) discovery.decide(name, keep);
  }

  private static void
  schedule() {
    boolean started = true;

    while (started) {
      started = false;

      for (Discovery discovery : new ArrayList<>(discoveries)) {
        if (discovery.next()) started = true;
      }
    }
  }

  private final class Discovery implements NsdManager.DiscoveryListener {
    private final Map<String, Service> found = new HashMap<>();
    private final LinkedHashSet<Service> line = new LinkedHashSet<>();
    private final Set<String> up = new HashSet<>();
    private int resolving = 0;
    private int resolved = 0;
    boolean closed = false;

    void
    close() {
      synchronized (lock) {
        closed = true;

        try {
          manager.stopServiceDiscovery(this);
        } catch (IllegalArgumentException e) {
          // The system already dropped a failed discovery
        }

        for (Service service : found.values()) service.close();

        for (String name : up) nativeOnDown(nativeId, name);

        found.clear();
        line.clear();
        up.clear();
        discoveries.remove(this);

        schedule();
      }
    }

    boolean
    next() {
      while (!line.isEmpty() && resolving < MAX_RESOLVING && resolved + resolving < MAX_SERVICES && (WATCH || busy == 0)) {
        Iterator<Service> head = line.iterator();
        Service service = head.next();
        head.remove();

        if (service.start()) {
          if (!WATCH) {
            discoveries.remove(this);
            discoveries.add(this);
          }

          return true;
        }
      }

      return false;
    }

    void
    forget(Service service) {
      found.remove(service.name);
      line.remove(service);
      service.close();

      if (service.resolved) resolved--;

      if (up.remove(service.name)) nativeOnDown(nativeId, service.name);
    }

    void
    update(Service service, NsdServiceInfo info, List<InetAddress> hosts) {
      String name = service.name;
      ArrayList<String> addresses = new ArrayList<>();

      for (InetAddress host : hosts) {
        if (host != null) addresses.add(host.getHostAddress());
      }

      // Its addresses expired, so down until they return
      if (addresses.isEmpty()) {
        if (up.remove(name)) nativeOnDown(nativeId, name);
        return;
      }

      Map<String, byte[]> attributes = info.getAttributes();
      String[] keys = attributes.keySet().toArray(new String[0]);
      String[] values = new String[keys.length];

      for (int i = 0; i < keys.length; i++) {
        byte[] value = attributes.get(keys[i]);
        values[i] = value == null ? "" : new String(value, StandardCharsets.UTF_8);
      }

      up.add(name);

      nativeOnUp(nativeId, name, addresses.toArray(new String[0]), info.getPort(), keys, values);
    }

    void
    decide(String name, boolean keep) {
      synchronized (lock) {
        Service service = found.get(name);

        if (closed || service == null || !service.asking) return;

        if (keep) admit(service);
        else found.remove(name);
      }
    }

    private void
    admit(Service service) {
      service.asking = false;
      line.add(service);

      schedule();
    }

    @Override
    public void
    onServiceFound(NsdServiceInfo info) {
      synchronized (lock) {
        if (closed) return;

        Service service = found.get(info.getServiceName());

        // Reported once per network that carries it
        if (service != null) {
          service.networks++;
          return;
        }

        service = new Service(this, info);
        found.put(service.name, service);

        if (filter) nativeOnFound(nativeId, service.name);
        else admit(service);
      }
    }

    @Override
    public void
    onServiceLost(NsdServiceInfo info) {
      synchronized (lock) {
        if (closed) return;

        Service service = found.get(info.getServiceName());

        if (service == null || --service.networks > 0) return;

        forget(service);
        schedule();
      }
    }

    @Override
    public void
    onDiscoveryStarted(String serviceType) {}

    @Override
    public void
    onStartDiscoveryFailed(String serviceType, int errorCode) {
      nativeOnFail(nativeId, errorCode);
    }

    @Override
    public void
    onDiscoveryStopped(String serviceType) {}

    @Override
    public void
    onStopDiscoveryFailed(String serviceType, int errorCode) {}
  }

  private final class Service {
    final Discovery discovery;
    final NsdServiceInfo info;
    final String name;
    int networks = 1;
    // Waits for the filter, holding no turn and no place in line
    boolean asking = true;
    boolean resolving = false;
    boolean resolved = false;
    boolean closed = false;
    private Object listener = null;

    Service(Discovery discovery, NsdServiceInfo info) {
      this.discovery = discovery;
      this.info = info;
      this.name = info.getServiceName();
    }

    boolean
    start() {
      try {
        if (WATCH) {
          Watcher watcher = new Watcher(this);
          listener = watcher;
          manager.registerServiceInfoCallback(info, Runnable::run, watcher);
        } else {
          Resolve resolve = new Resolve(this);
          listener = resolve;
          manager.resolveService(info, resolve);
        }
      } catch (IllegalArgumentException e) {
        listener = null;
        discovery.forget(this);
        return false;
      }

      resolving = true;
      discovery.resolving++;
      busy++;
      return true;
    }

    private void
    ended() {
      resolving = false;
      discovery.resolving--;
      busy--;
    }

    // Before API 34 a resolve cannot be stopped, so it holds the app's turn
    void
    close() {
      closed = true;

      if (!(listener instanceof Watcher)) return;

      try {
        manager.unregisterServiceInfoCallback((Watcher) listener);
      } catch (IllegalArgumentException e) {
        // Its registration failed
      }

      listener = null;

      if (resolving) ended();
    }

    void
    onUpdate(Object from, NsdServiceInfo info, List<InetAddress> hosts) {
      if (from != listener) return;

      if (!WATCH || closed) listener = null;

      if (resolving) {
        ended();

        if (!closed) {
          resolved = true;
          discovery.resolved++;
        }
      }

      if (!closed) discovery.update(this, info, hosts);

      schedule();
    }

    void
    onFail(Object from) {
      if (from != listener) return;

      listener = null;
      ended();

      if (!closed) discovery.forget(this);

      schedule();
    }
  }

  private final class Resolve implements NsdManager.ResolveListener {
    private final Service service;

    Resolve(Service service) {
      this.service = service;
    }

    @Override
    public void
    onServiceResolved(NsdServiceInfo resolved) {
      synchronized (lock) {
        service.onUpdate(this, resolved, Collections.singletonList(resolved.getHost()));
      }
    }

    // On FAILURE_ALREADY_ACTIVE something else in the app is resolving
    @Override
    public void
    onResolveFailed(NsdServiceInfo info, int errorCode) {
      synchronized (lock) {
        service.onFail(this);
      }
    }
  }

  private final class Watcher implements NsdManager.ServiceInfoCallback {
    private final Service service;

    Watcher(Service service) {
      this.service = service;
    }

    // As FAILURE_MAX_LIMIT, so the next name still resolves
    @Override
    public void
    onServiceInfoCallbackRegistrationFailed(int errorCode) {
      synchronized (lock) {
        service.onFail(this);
      }
    }

    @Override
    public void
    onServiceUpdated(NsdServiceInfo info) {
      synchronized (lock) {
        service.onUpdate(this, info, info.getHostAddresses());
      }
    }

    // Discovery reports it lost too
    @Override
    public void
    onServiceLost() {}

    @Override
    public void
    onServiceInfoCallbackUnregistered() {}
  }

  private static native void
  nativeOnFound(long nativeId, String name);

  private static native void
  nativeOnUp(long nativeId, String name, String[] addresses, int port, String[] keys, String[] values);

  private static native void
  nativeOnDown(long nativeId, String name);
}
