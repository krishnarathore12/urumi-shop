"use client";

import { useEffect, useState } from "react";
import { AuditLogEntry } from "@/lib/types";
import {
  Plus,
  Trash2,
  CheckCircle2,
  XCircle,
  Activity,
  Loader2,
} from "lucide-react";

const ACTION_CONFIG: Record<
  string,
  { icon: typeof Plus; color: string; label: string }
> = {
  STORE_CREATE: {
    icon: Plus,
    color: "text-blue-500",
    label: "Store Created",
  },
  STORE_DELETE: {
    icon: Trash2,
    color: "text-red-500",
    label: "Store Deleted",
  },
  STORE_PROVISION_SUCCESS: {
    icon: CheckCircle2,
    color: "text-emerald-500",
    label: "Provisioning Succeeded",
  },
  STORE_PROVISION_FAILED: {
    icon: XCircle,
    color: "text-red-500",
    label: "Provisioning Failed",
  },
};

function timeAgo(dateString: string): string {
  const now = Date.now();
  const then = new Date(dateString).getTime();
  const diffSeconds = Math.floor((now - then) / 1000);

  if (diffSeconds < 60) return "just now";
  if (diffSeconds < 3600) return `${Math.floor(diffSeconds / 60)}m ago`;
  if (diffSeconds < 86400) return `${Math.floor(diffSeconds / 3600)}h ago`;
  return `${Math.floor(diffSeconds / 86400)}d ago`;
}

export function ActivityFeed({ refreshKey }: { refreshKey?: number }) {
  const [entries, setEntries] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function fetchAudit() {
      try {
        setLoading(true);
        const res = await fetch("http://localhost:8000/api/audit/?limit=20", {
          credentials: "include",
        });
        if (res.ok) {
          const data = await res.json();
          setEntries(data);
        }
      } catch (err) {
        console.error("Failed to fetch audit log", err);
      } finally {
        setLoading(false);
      }
    }
    fetchAudit();
  }, [refreshKey]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-8">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (entries.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-8 text-muted-foreground">
        <Activity className="h-6 w-6 mb-2 opacity-40" />
        <p className="text-sm">No activity yet</p>
      </div>
    );
  }

  return (
    <div className="space-y-1">
      {entries.map((entry) => {
        const config = ACTION_CONFIG[entry.action] || {
          icon: Activity,
          color: "text-muted-foreground",
          label: entry.action,
        };
        const Icon = config.icon;
        return (
          <div
            key={entry.id}
            className="flex items-start gap-3 px-3 py-2.5 rounded-lg hover:bg-muted/50 transition-colors"
          >
            <div className={`mt-0.5 ${config.color}`}>
              <Icon className="h-4 w-4" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm">
                <span className="font-medium">{config.label}</span>
                {entry.store_name && (
                  <span className="text-muted-foreground">
                    {" "}
                    &mdash;{" "}
                    <code className="text-xs bg-muted px-1.5 py-0.5 rounded font-mono">
                      {entry.store_name}
                    </code>
                  </span>
                )}
              </p>
              {entry.detail && (
                <p className="text-xs text-muted-foreground mt-0.5 truncate">
                  {entry.detail}
                </p>
              )}
            </div>
            <span className="text-xs text-muted-foreground whitespace-nowrap">
              {entry.created_at ? timeAgo(entry.created_at) : ""}
            </span>
          </div>
        );
      })}
    </div>
  );
}
