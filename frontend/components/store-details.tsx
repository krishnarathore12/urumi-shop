"use client";

import { useEffect, useRef, useState } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { Store } from "@/lib/types";
import {
  X,
  ExternalLink,
  Terminal,
  Globe,
  KeyRound,
  User,
  Clock,
  Activity,
  Copy,
  Check,
  ShieldCheck,
  Container,
  Eye,
  EyeOff,
  AlertTriangle,
  Timer,
} from "lucide-react";

interface StoreDetailsProps {
  store: Store;
  onClose: () => void;
  onStoreUpdate: () => void;
}

type Tab = "details" | "logs";

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <button
      onClick={handleCopy}
      className="inline-flex items-center justify-center h-6 w-6 rounded hover:bg-muted transition-colors"
      title="Copy to clipboard"
    >
      {copied ? (
        <Check className="h-3 w-3 text-green-500" />
      ) : (
        <Copy className="h-3 w-3 text-muted-foreground" />
      )}
    </button>
  );
}

function PasswordField({ password }: { password: string }) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="flex items-center gap-2">
      <code className="bg-muted px-2.5 py-1 rounded text-sm font-mono select-all">
        {visible ? password : "••••••••"}
      </code>
      <button
        onClick={() => setVisible(!visible)}
        className="inline-flex items-center justify-center h-6 w-6 rounded hover:bg-muted transition-colors"
        title={visible ? "Hide password" : "Show password"}
      >
        {visible ? (
          <EyeOff className="h-3 w-3 text-muted-foreground" />
        ) : (
          <Eye className="h-3 w-3 text-muted-foreground" />
        )}
      </button>
      <CopyButton text={password} />
    </div>
  );
}

function formatDuration(startISO: string, endISO: string): string {
  const start = new Date(startISO).getTime();
  const end = new Date(endISO).getTime();
  const diffMs = end - start;
  if (diffMs < 0) return "—";
  const seconds = Math.floor(diffMs / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return `${minutes}m ${remainingSeconds}s`;
}

export function StoreDetails({
  store,
  onClose,
  onStoreUpdate,
}: StoreDetailsProps) {
  const [activeTab, setActiveTab] = useState<Tab>(
    store.status === "PROVISIONING" ? "logs" : "details"
  );
  const [logs, setLogs] = useState<string[]>([]);
  const [wsStatus, setWsStatus] = useState<
    "idle" | "connecting" | "provisioning" | "complete" | "failed"
  >("idle");
  const scrollRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  // Track whether we've already received a terminal signal so we never reconnect
  const terminalRef = useRef(false);

  // Derived values
  const namespace = `store-${store.name}`;
  const storeUrl = store.url || `http://${store.name}.localhost`;
  const adminUrl = `${storeUrl}/wp-admin`;
  const isProvisioning = store.status === "PROVISIONING";
  const isReady = store.status === "READY";
  const isFailed = store.status === "FAILED";

  // Provisioning duration
  const provisioningDuration =
    store.created_at && store.provisioned_at
      ? formatDuration(store.created_at, store.provisioned_at)
      : null;

  // Connect to WebSocket for logs when store is provisioning
  useEffect(() => {
    // Don't connect if store is already done or we already got a terminal signal
    if (!isProvisioning || terminalRef.current) return;

    setWsStatus("connecting");

    const protocol =
      window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${protocol}//${window.location.hostname}:8000/api/stores/ws/${store.id}`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;
    let alive = true;

    ws.onopen = () => {
      if (!alive) return;
      setWsStatus("provisioning");
    };

    ws.onmessage = (event) => {
      if (!alive) return;
      const message = event.data;

      if (message === "PROVISIONING_COMPLETE") {
        terminalRef.current = true;
        setWsStatus("complete");
        onStoreUpdate();
      } else if (message === "PROVISIONING_FAILED") {
        terminalRef.current = true;
        setWsStatus("failed");
        onStoreUpdate();
      } else {
        // Skip JSON credentials payload
        try {
          const data = JSON.parse(message);
          if (data.url && data.admin_user) return;
        } catch {
          // Not JSON — regular log line
        }
        setLogs((prev) => [...prev, message]);
      }
    };

    ws.onerror = () => {
      // Background task is independent; don't mark as failed
    };

    ws.onclose = () => {
      // Nothing to do — background task keeps running
    };

    return () => {
      alive = false;
      ws.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.id, isProvisioning]);

  // Auto-scroll logs
  useEffect(() => {
    if (scrollRef.current) {
      const scrollContainer = scrollRef.current.querySelector(
        "[data-radix-scroll-area-viewport]"
      );
      if (scrollContainer) {
        scrollContainer.scrollTop = scrollContainer.scrollHeight;
      }
    }
  }, [logs]);

  const statusConfig = {
    READY: {
      color:
        "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800",
      dot: "bg-emerald-500",
      label: "Running",
    },
    FAILED: {
      color:
        "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 border border-red-200 dark:border-red-800",
      dot: "bg-red-500",
      label: "Failed",
    },
    PROVISIONING: {
      color:
        "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 border border-amber-200 dark:border-amber-800",
      dot: "bg-amber-500 animate-pulse",
      label: "Provisioning",
    },
  };

  const currentStatus = statusConfig[store.status];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm">
      <div className="w-full max-w-3xl rounded-xl border bg-background shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        {/* Header */}
        <div className="flex items-center justify-between border-b px-6 py-4">
          <div className="flex items-center gap-3">
            <div>
              <h2 className="text-lg font-semibold">{store.name}</h2>
              <div className="flex items-center gap-2 mt-0.5">
                <div
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-medium ${currentStatus.color}`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${currentStatus.dot}`}
                  />
                  {currentStatus.label}
                </div>
                {provisioningDuration && (
                  <div className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                    <Timer className="h-3 w-3" />
                    {provisioningDuration}
                  </div>
                )}
              </div>
            </div>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        {/* Failure Banner */}
        {isFailed && store.failure_reason && (
          <div className="px-6 py-3 bg-red-50 dark:bg-red-950/30 border-b border-red-200 dark:border-red-900">
            <div className="flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 text-red-500 mt-0.5 shrink-0" />
              <div>
                <p className="text-sm font-medium text-red-700 dark:text-red-400">
                  Provisioning Failed
                </p>
                <p className="text-xs text-red-600 dark:text-red-500 mt-0.5">
                  {store.failure_reason}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Tabs */}
        <div className="flex border-b px-6">
          <button
            className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
              activeTab === "details"
                ? "border-primary text-primary"
                : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
            onClick={() => setActiveTab("details")}
          >
            <span className="flex items-center gap-2">
              <Activity className="h-4 w-4" />
              Details
            </span>
          </button>
          <button
            className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
              activeTab === "logs"
                ? "border-primary text-primary"
                : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
            onClick={() => setActiveTab("logs")}
          >
            <span className="flex items-center gap-2">
              <Terminal className="h-4 w-4" />
              Logs
              {isProvisioning && (
                <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
              )}
            </span>
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-auto">
          {activeTab === "details" && (
            <div className="p-6 space-y-6">
              {/* Overview Section */}
              <div>
                <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">
                  Overview
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="rounded-lg border p-4 space-y-1">
                    <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground uppercase">
                      <Globe className="h-3.5 w-3.5" />
                      Store URL
                    </div>
                    {isReady ? (
                      <div className="flex items-center gap-2">
                        <a
                          href={storeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-sm text-primary hover:underline font-mono truncate"
                        >
                          {storeUrl}
                        </a>
                        <ExternalLink className="h-3 w-3 text-muted-foreground shrink-0" />
                      </div>
                    ) : (
                      <p className="text-sm text-muted-foreground italic">
                        Available after provisioning
                      </p>
                    )}
                  </div>

                  <div className="rounded-lg border p-4 space-y-1">
                    <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground uppercase">
                      <Clock className="h-3.5 w-3.5" />
                      Created
                    </div>
                    <p className="text-sm">
                      {store.created_at
                        ? new Date(store.created_at).toLocaleString()
                        : "—"}
                    </p>
                  </div>

                  <div className="rounded-lg border p-4 space-y-1">
                    <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground uppercase">
                      <Container className="h-3.5 w-3.5" />
                      Namespace
                    </div>
                    <div className="flex items-center gap-2">
                      <code className="text-sm font-mono bg-muted px-2 py-0.5 rounded">
                        {namespace}
                      </code>
                      <CopyButton text={namespace} />
                    </div>
                  </div>

                  <div className="rounded-lg border p-4 space-y-1">
                    <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground uppercase">
                      <Timer className="h-3.5 w-3.5" />
                      Provisioning Duration
                    </div>
                    <p className="text-sm">
                      {provisioningDuration || (
                        <span className="text-muted-foreground italic">
                          {isProvisioning ? "In progress..." : "—"}
                        </span>
                      )}
                    </p>
                  </div>

                  <div className="rounded-lg border p-4 space-y-1">
                    <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground uppercase">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Admin Panel
                    </div>
                    {isReady ? (
                      <div className="flex items-center gap-2">
                        <a
                          href={adminUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-sm text-primary hover:underline font-mono truncate"
                        >
                          {adminUrl}
                        </a>
                        <ExternalLink className="h-3 w-3 text-muted-foreground shrink-0" />
                      </div>
                    ) : (
                      <p className="text-sm text-muted-foreground italic">
                        Available after provisioning
                      </p>
                    )}
                  </div>

                  {isFailed && store.failure_reason && (
                    <div className="rounded-lg border border-red-200 dark:border-red-900 p-4 space-y-1 bg-red-50/50 dark:bg-red-950/20">
                      <div className="flex items-center gap-2 text-xs font-medium text-red-600 dark:text-red-400 uppercase">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        Failure Reason
                      </div>
                      <p className="text-sm text-red-700 dark:text-red-400">
                        {store.failure_reason}
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {/* Credentials Section */}
              {(isReady || store.admin_user) && (
                <div>
                  <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">
                    Admin Credentials
                  </h3>
                  <div className="rounded-lg border divide-y">
                    <div className="flex items-center justify-between p-4">
                      <div className="flex items-center gap-2">
                        <User className="h-4 w-4 text-muted-foreground" />
                        <span className="text-sm font-medium">Username</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <code className="bg-muted px-2.5 py-1 rounded text-sm font-mono select-all">
                          {store.admin_user || "user"}
                        </code>
                        <CopyButton text={store.admin_user || "user"} />
                      </div>
                    </div>
                    <div className="flex items-center justify-between p-4">
                      <div className="flex items-center gap-2">
                        <KeyRound className="h-4 w-4 text-muted-foreground" />
                        <span className="text-sm font-medium">Password</span>
                      </div>
                      <PasswordField
                        password={store.admin_password || "—"}
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Kubernetes Info */}
              <div>
                <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">
                  Kubernetes Resources
                </h3>
                <div className="rounded-lg border bg-muted/30 p-4 space-y-2">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">Namespace</span>
                    <code className="font-mono text-xs bg-muted px-2 py-0.5 rounded">
                      {namespace}
                    </code>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">
                      Helm Release
                    </span>
                    <code className="font-mono text-xs bg-muted px-2 py-0.5 rounded">
                      {store.name}
                    </code>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">Chart</span>
                    <code className="font-mono text-xs bg-muted px-2 py-0.5 rounded">
                      woocommerce/0.1.0
                    </code>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">
                      Ingress Host
                    </span>
                    <code className="font-mono text-xs bg-muted px-2 py-0.5 rounded">
                      {store.name}.localhost
                    </code>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">Database</span>
                    <code className="font-mono text-xs bg-muted px-2 py-0.5 rounded">
                      MariaDB (in-cluster)
                    </code>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">Security</span>
                    <code className="font-mono text-xs bg-muted px-2 py-0.5 rounded">
                      Non-root, NetworkPolicy, ResourceQuota
                    </code>
                  </div>
                </div>
              </div>

              {/* Quick Actions */}
              {isReady && (
                <div>
                  <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">
                    Quick Actions
                  </h3>
                  <div className="flex flex-wrap gap-3">
                    <a
                      href={storeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Button variant="outline" size="sm" className="gap-2">
                        <Globe className="h-4 w-4" />
                        Visit Store
                      </Button>
                    </a>
                    <a
                      href={adminUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Button variant="outline" size="sm" className="gap-2">
                        <ShieldCheck className="h-4 w-4" />
                        Admin Panel
                      </Button>
                    </a>
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-2"
                      onClick={() => setActiveTab("logs")}
                    >
                      <Terminal className="h-4 w-4" />
                      View Logs
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === "logs" && (
            <div className="flex flex-col h-[500px]">
              <div className="flex-1 bg-zinc-950 p-4 font-mono text-sm text-green-400 overflow-hidden">
                <ScrollArea className="h-full" ref={scrollRef}>
                  {logs.length === 0 && !isProvisioning && (
                    <div className="flex flex-col items-center justify-center h-full text-muted-foreground">
                      <Terminal className="h-8 w-8 mb-2 opacity-40" />
                      <p className="text-sm">
                        {isReady
                          ? "Store provisioned. No live logs."
                          : isFailed
                            ? "Provisioning failed. No logs available."
                            : "No logs available."}
                      </p>
                    </div>
                  )}
                  {logs.map((log, i) => (
                    <div
                      key={i}
                      className="whitespace-pre-wrap break-all border-l-2 border-transparent hover:border-green-800 pl-2 py-0.5"
                    >
                      <span className="opacity-40 select-none mr-2 text-xs">
                        $
                      </span>
                      {log}
                    </div>
                  ))}
                  {(isProvisioning || wsStatus === "provisioning") && (
                    <div className="animate-pulse mt-2 text-green-500">_</div>
                  )}
                </ScrollArea>
              </div>

              {/* Completion banner inside logs tab */}
              {wsStatus === "complete" && (
                <div className="p-4 bg-emerald-500/10 border-t border-emerald-500/20">
                  <p className="text-sm font-medium text-emerald-600 flex items-center gap-2">
                    <Check className="h-4 w-4" />
                    Store provisioned successfully!
                  </p>
                </div>
              )}
              {wsStatus === "failed" && (
                <div className="p-4 bg-red-500/10 border-t border-red-500/20">
                  <p className="text-sm font-medium text-red-600 flex items-center gap-2">
                    <X className="h-4 w-4" />
                    Provisioning failed.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end border-t px-6 py-3">
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}
