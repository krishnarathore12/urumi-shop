"use client";

import { authClient } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { Loader2, Plus, LogOut, ExternalLink, Trash2, Eye, Globe, ShieldCheck, Barcode, ShoppingBag, ArrowRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useEffect } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StoreDetails } from "@/components/store-details";
import { ActivityFeed } from "@/components/activity-feed";
import { Store } from "@/lib/types";

export default function LandingPage() {
  const { data: session, isPending } = authClient.useSession();
  const router = useRouter();
  const [stores, setStores] = useState<Store[]>([]);
  const [loadingStores, setLoadingStores] = useState(false);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [newStoreName, setNewStoreName] = useState("");
  const [activeStore, setActiveStore] = useState<Store | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const handleSignOut = async () => {
    await authClient.signOut({
      fetchOptions: {
        onSuccess: () => {
          router.refresh();
        },
      },
    });
  };

  const fetchStores = async () => {
    try {
        setLoadingStores(true);
        const response = await fetch("http://localhost:8000/api/stores/", {
            credentials: 'include' 
        });
        if (response.ok) {
            const data = await response.json();
            setStores(data);
            setRefreshKey((k) => k + 1);
        }
    } catch (error) {
        console.error("Failed to fetch stores", error);
    } finally {
        setLoadingStores(false);
    }
  };

  useEffect(() => {
    if (session) {
        fetchStores();
    }
  }, [session]);

  const handleDeleteStore = async (storeId: string, storeName: string) => {
    if (!confirm(`Are you sure you want to delete store "${storeName}"? This action cannot be undone.`)) {
        return;
    }

    try {
        const response = await fetch(`http://localhost:8000/api/stores/${storeId}`, {
            method: "DELETE",
            credentials: 'include'
        });

        if (response.ok) {
            setStores(prev => prev.filter(s => s.id !== storeId));
        } else {
            alert("Failed to delete store");
        }
    } catch (error) {
        console.error("Error deleting store:", error);
        alert("Error deleting store");
    }
  };

  const handleCreateStore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newStoreName) return;

    try {
        const response = await fetch("http://localhost:8000/api/stores/", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: newStoreName }),
            credentials: 'include'
        });

        if (response.ok) {
            const data = await response.json();
            setStores(prev => [...prev, data]);
            setIsCreateOpen(false);
            setNewStoreName("");
            // Open details immediately (will show provisioning logs)
            setActiveStore(data);
        } else {
            alert("Failed to create store");
        }
    } catch (error) {
        console.error("Error creating store:", error);
        alert("Error creating store");
    }
  };

  if (isPending) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground transition-colors duration-300">
      {/* Navigation */}
      <header className="sticky top-0 z-50 w-full border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
        <div className="container mx-auto flex h-16 items-center justify-between px-4">
          <div className="flex items-center gap-2 font-bold text-xl tracking-tight">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Barcode className="h-5 w-5" />
            </div>
            <span>Urumi Shop</span>
          </div>

          <nav className="flex items-center gap-4">
            {session ? (
              <div className="flex items-center gap-4">
                <span className="text-sm text-muted-foreground hidden md:inline-block">
                  {session.user.email}
                </span>
                <Button variant="ghost" size="sm" onClick={handleSignOut} className="gap-2">
                  <LogOut className="h-4 w-4" />
                  Sign Out
                </Button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Link href="/login?mode=signup">
                  <Button variant="ghost" size="sm">Sign Up</Button>
                </Link>
                <Link href="/login">
                  <Button size="sm">Get Started</Button>
                </Link>
              </div>
            )}
          </nav>
        </div>
      </header>

      <main className="flex-1">
        {session ? (
          /* Authenticated Dashboard View */
          <div className="container mx-auto py-12 px-4 animate-in fade-in slide-in-from-bottom-4 duration-500">
            <div className="mb-8 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div>
                <h1 className="text-3xl font-bold tracking-tight">Dashboard</h1>
                <p className="text-muted-foreground">
                  Manage your deployed stores and resources.
                </p>
              </div>
              
              <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
                <DialogTrigger asChild>
                    <Button className="gap-2 shadow-lg hover:shadow-xl transition-all">
                        <Plus className="h-4 w-4" />
                        Create New Store
                    </Button>
                </DialogTrigger>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Create New Store</DialogTitle>
                        <DialogDescription>
                            Provision a new WooCommerce store. This will deploy a new Kubernetes namespace and resources.
                        </DialogDescription>
                    </DialogHeader>
                    <form onSubmit={handleCreateStore} className="space-y-4 py-4">
                        <div className="space-y-2">
                            <Label htmlFor="store-name">Store Name</Label>
                            <Input 
                                id="store-name" 
                                placeholder="my-awesome-store" 
                                value={newStoreName}
                                onChange={(e) => setNewStoreName(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                                required
                            />
                            <p className="text-xs text-muted-foreground">
                                Only lowercase letters, numbers, and hyphens.
                            </p>
                        </div>
                        <DialogFooter>
                            <Button type="submit">Provision Store</Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
              </Dialog>
            </div>

            {loadingStores ? (
                <div className="flex justify-center py-12">
                    <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
                </div>
            ) : stores.length === 0 ? ( 
                /* Empty State */
                <div className="rounded-xl border border-dashed bg-muted/40 p-12 text-center h-[400px] flex flex-col items-center justify-center">
                <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-muted shadow-sm">
                    <ShoppingBag className="h-8 w-8 text-muted-foreground" />
                </div>
                <h3 className="mt-6 text-xl font-semibold">No stores deployed</h3>
                <p className="mt-2 text-muted-foreground max-w-sm mx-auto">
                    You haven&apos;t created any stores yet. Start by provisioning a new WooCommerce or Medusa store.
                </p>
                <Button variant="outline" className="mt-8 gap-2" onClick={() => setIsCreateOpen(true)}>
                    <Plus className="h-4 w-4" />
                    Provision Store
                </Button>
                </div>
            ) : (
                /* Store List */
                <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                    {stores.map((store) => (
                        <div 
                            key={store.id} 
                            className="group rounded-lg border bg-card text-card-foreground shadow-sm hover:shadow-md transition-all cursor-pointer"
                            onClick={() => setActiveStore(store)}
                        >
                            <div className="p-6">
                                <div className="flex items-center justify-between mb-3">
                                    <div className="font-semibold text-lg truncate pr-2">{store.name}</div>
                                    <div className="flex items-center gap-2 shrink-0">
                                        <div className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-medium ${
                                            store.status === 'READY' 
                                                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400' 
                                                : store.status === 'FAILED' 
                                                    ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400' 
                                                    : 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400'
                                        }`}>
                                            <span className={`h-1.5 w-1.5 rounded-full ${
                                                store.status === 'READY' ? 'bg-emerald-500' :
                                                store.status === 'FAILED' ? 'bg-red-500' :
                                                'bg-amber-500 animate-pulse'
                                            }`} />
                                            {store.status === 'READY' ? 'Running' : store.status === 'FAILED' ? 'Failed' : 'Provisioning'}
                                        </div>
                                    </div>
                                </div>
                                
                                <div className="space-y-3">
                                    <div className="text-sm text-muted-foreground">
                                        Created {store.created_at ? new Date(store.created_at).toLocaleDateString() : '—'}
                                    </div>

                                    {store.status === 'READY' && (
                                        <div className="flex items-center gap-4 text-sm">
                                            <a 
                                                href={store.url || `http://${store.name}.localhost`} 
                                                target="_blank" 
                                                rel="noopener noreferrer" 
                                                className="flex items-center gap-1 text-primary hover:underline"
                                                onClick={(e) => e.stopPropagation()}
                                            >
                                                <Globe className="h-3.5 w-3.5" />
                                                Store
                                            </a>
                                            <a 
                                                href={`${store.url || `http://${store.name}.localhost`}/wp-admin`} 
                                                target="_blank" 
                                                rel="noopener noreferrer" 
                                                className="flex items-center gap-1 text-primary hover:underline"
                                                onClick={(e) => e.stopPropagation()}
                                            >
                                                <ShieldCheck className="h-3.5 w-3.5" />
                                                Admin
                                            </a>
                                        </div>
                                    )}

                                    <div className="text-xs text-muted-foreground font-mono">
                                        ns: store-{store.name}
                                    </div>
                                </div>
                            </div>

                            <div className="border-t px-6 py-3 flex items-center justify-between">
                                <Button 
                                    variant="ghost" 
                                    size="sm" 
                                    className="gap-2 text-muted-foreground hover:text-foreground"
                                    onClick={(e) => { e.stopPropagation(); setActiveStore(store); }}
                                >
                                    <Eye className="h-3.5 w-3.5" />
                                    View Details
                                </Button>
                                <Button 
                                    variant="ghost" 
                                    size="icon"
                                    className="h-8 w-8 text-muted-foreground hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20"
                                    onClick={(e) => { e.stopPropagation(); handleDeleteStore(store.id, store.name); }}
                                    title="Delete Store"
                                >
                                    <Trash2 className="h-4 w-4" />
                                </Button>
                            </div>
                        </div>
                    ))}
                </div>
            )}
            
            {/* Activity Feed */}
            {stores.length > 0 && (
              <div className="mt-10">
                <h2 className="text-xl font-semibold tracking-tight mb-4">Recent Activity</h2>
                <div className="rounded-lg border bg-card">
                  <ActivityFeed refreshKey={refreshKey} />
                </div>
              </div>
            )}

            {activeStore && (
                <StoreDetails 
                    store={activeStore}
                    onClose={() => { setActiveStore(null); }}
                    onStoreUpdate={async () => {
                        await fetchStores();
                        // Refresh the active store with latest data
                        try {
                            const res = await fetch(`http://localhost:8000/api/stores/${activeStore.id}`, {
                                credentials: 'include'
                            });
                            if (res.ok) {
                                const updated = await res.json();
                                setActiveStore(updated);
                            }
                        } catch {}
                    }}
                />
            )}

          </div>
        ) : (
          /* Unauthenticated Hero View */
          <div className="relative isolate pt-14 dark:bg-zinc-950">
            <div className="py-24 sm:py-32 lg:pb-40">
              <div className="mx-auto max-w-7xl px-6 lg:px-8">
                <div className="mx-auto max-w-2xl text-center">
                  <h1 className="text-4xl font-bold tracking-tight text-foreground sm:text-6xl bg-clip-text text-transparent bg-gradient-to-r from-primary to-purple-600">
                    Deploy E-commerce Stores in Seconds
                  </h1>
                  <p className="mt-6 text-lg leading-8 text-muted-foreground">
                    A powerful Kubernetes-native orchestration platform for provisioning WooCommerce and MedusaJS stores with ease. Built for scale, reliability, and speed.
                  </p>
                  <div className="mt-10 flex items-center justify-center gap-x-6">
                    <Link href="/login">
                      <Button size="lg" className="h-12 px-8 text-base shadow-xl hover:shadow-2xl transition-all hover:scale-105 active:scale-95 duration-200">
                        Get Started
                      </Button>
                    </Link>
                    <Link href="/about">
                      <Button variant="outline" size="lg" className="h-12 px-8 text-base shadow-md hover:shadow-lg transition-all hover:scale-105 active:scale-95 duration-200 gap-2">
                        Learn More <ArrowRight className="h-4 w-4" />
                      </Button>
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      <footer className="border-t bg-muted/20 py-8">
        <div className="container mx-auto px-4 flex flex-col md:flex-row items-center justify-between gap-4">
          <p className="text-sm text-muted-foreground">
            &copy; {new Date().getFullYear()} Urumi Shop. Built by Krishna Rathore.
          </p>
          <div className="flex items-center gap-4">
             <a href="https://github.com/krishnarathore12" target="_blank" rel="noopener noreferrer" className="text-sm text-muted-foreground hover:text-foreground transition-colors">
               GitHub
             </a>
             <a href="https://krishnarathore12.github.io/" target="_blank" rel="noopener noreferrer" className="text-sm text-muted-foreground hover:text-foreground transition-colors">
               Portfolio
             </a>
          </div>
        </div>
      </footer>
    </div>
  );
}