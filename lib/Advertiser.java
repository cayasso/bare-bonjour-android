package to.holepunch.bare.bonjour;

import android.content.Context;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;

public final class Advertiser extends NsdTask {
  private final NsdServiceInfo info = new NsdServiceInfo();
  private Registration registration = null;

  public Advertiser(long nativeId, Context context, String type, String name, int port) {
    super(nativeId, context);

    info.setServiceType(type);
    info.setServiceName(name);
    info.setPort(port);
  }

  public void
  setAttribute(String key, String value) {
    info.setAttribute(key, value);
  }

  // A listener serves one registration, and the last may still be ending.
  @Override
  void
  begin() {
    registration = new Registration();
    manager.registerService(info, NsdManager.PROTOCOL_DNS_SD, registration);
  }

  @Override
  void
  end() {
    try {
      manager.unregisterService(registration);
    } catch (IllegalArgumentException e) {
      // The system already dropped a failed registration
    }
  }

  private final class Registration implements NsdManager.RegistrationListener {
    @Override
    public void
    onServiceRegistered(NsdServiceInfo registered) {
      nativeOnRegister(nativeId, registered.getServiceName());
    }

    @Override
    public void
    onRegistrationFailed(NsdServiceInfo info, int errorCode) {
      nativeOnFail(nativeId, errorCode);
    }

    @Override
    public void
    onServiceUnregistered(NsdServiceInfo info) {}

    @Override
    public void
    onUnregistrationFailed(NsdServiceInfo info, int errorCode) {}
  }

  private static native void
  nativeOnRegister(long nativeId, String name);
}
