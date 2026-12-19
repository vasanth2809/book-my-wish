declare namespace chrome {
  namespace runtime {
    interface MessageSender {
      tab?: tabs.Tab;
      frameId?: number;
      url?: string;
      id?: string;
    }
    interface Port {
      name: string;
      disconnect(): void;
      postMessage(message: unknown): void;
      onMessage: { addListener(cb: (msg: unknown) => void): void };
      onDisconnect: { addListener(cb: () => void): void };
    }
    function connectNative(application: string): Port;
    const id: string;
    const lastError: { message?: string } | undefined;
    function sendMessage<T = unknown>(message: unknown): Promise<T>;
    function getURL(path: string): string;
    const onMessage: {
      addListener(
        cb: (
          message: unknown,
          sender: MessageSender,
          sendResponse: (response?: unknown) => void,
        ) => boolean | void,
      ): void;
      removeListener(cb: (...args: never[]) => void): void;
    };
    const onInstalled: {
      addListener(cb: (details: { reason: string }) => void): void;
    };
    const onStartup: {
      addListener(cb: () => void): void;
    };
  }

  namespace storage {
    interface StorageChange {
      oldValue?: unknown;
      newValue?: unknown;
    }
    interface StorageArea {
      get<T = Record<string, unknown>>(keys?: string | string[] | Record<string, unknown> | null): Promise<T>;
      set(items: Record<string, unknown>): Promise<void>;
      remove(keys: string | string[]): Promise<void>;
    }
    const local: StorageArea;
    const onChanged: {
      addListener(cb: (changes: Record<string, StorageChange>, areaName: string) => void): void;
    };
  }

  namespace tabs {
    interface Tab {
      id?: number;
      url?: string;
      title?: string;
      active?: boolean;
      lastAccessed?: number;
      pendingUrl?: string;
      windowId?: number;
      status?: string;
    }
    function query(queryInfo: { active?: boolean; currentWindow?: boolean; url?: string | string[] }): Promise<Tab[]>;
    function get(tabId: number): Promise<Tab>;
    function sendMessage<T = unknown>(tabId: number, message: unknown): Promise<T>;
    function update(tabId: number, updateProperties: { active?: boolean; url?: string }): Promise<Tab>;
    function create(createProperties: { url?: string; active?: boolean }): Promise<Tab>;
    const onRemoved: {
      addListener(cb: (tabId: number, removeInfo: { windowId: number; isWindowClosing: boolean }) => void): void;
    };
    const onUpdated: {
      addListener(
        cb: (tabId: number, changeInfo: { status?: string; url?: string }, tab: Tab) => void,
      ): void;
    };
  }

  namespace windows {
    interface Window {
      id?: number;
      focused?: boolean;
    }
    function update(windowId: number, updateInfo: { focused?: boolean }): Promise<Window>;
  }

  namespace sidePanel {
    function setPanelBehavior(options: { openPanelOnActionClick?: boolean }): Promise<void>;
    function open(options: { tabId?: number; windowId?: number }): Promise<void>;
  }

  namespace notifications {
    interface NotificationOptions {
      type: 'basic';
      iconUrl: string;
      title: string;
      message: string;
      priority?: number;
    }
    function create(notificationId: string, options: NotificationOptions): Promise<string>;
    const onClicked: {
      addListener(cb: (notificationId: string) => void): void;
    };
  }

  namespace webNavigation {
    interface NavigationDetails {
      tabId: number;
      url: string;
      frameId: number;
      timeStamp: number;
    }
    const onCommitted: {
      addListener(cb: (details: NavigationDetails) => void, filter?: { url?: Array<{ hostSuffix?: string; hostEquals?: string }> }): void;
    };
    const onHistoryStateUpdated: {
      addListener(cb: (details: NavigationDetails) => void, filter?: { url?: Array<{ hostSuffix?: string; hostEquals?: string }> }): void;
    };
    const onCompleted: {
      addListener(cb: (details: NavigationDetails) => void, filter?: { url?: Array<{ hostSuffix?: string; hostEquals?: string }> }): void;
    };
  }

  namespace alarms {
    interface Alarm {
      name: string;
      scheduledTime: number;
    }
    function create(name: string, alarmInfo: { when?: number; delayInMinutes?: number }): Promise<void>;
    function clear(name: string): Promise<boolean>;
    function getAll(): Promise<Alarm[]>;
    const onAlarm: {
      addListener(cb: (alarm: Alarm) => void): void;
    };
  }

  namespace scripting {
    function executeScript(injection: { target: { tabId: number }; files?: string[] }): Promise<unknown[]>;
  }
}
