"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ArrowLeft, Server, ShieldCheck, Database, LayoutDashboard, Globe, Github, Terminal, Store, Zap, Box, Code, Barcode } from "lucide-react";

export default function AboutPage() {
  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      {/* Navigation */}
      <header className="sticky top-0 z-50 w-full border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
        <div className="container mx-auto flex h-16 items-center justify-between px-4">
          <div className="flex items-center gap-2 font-bold text-xl tracking-tight">
            <Link href="/" className="flex items-center gap-2 hover:opacity-80 transition-opacity">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <Barcode className="h-5 w-5" />
              </div>
              <span>Urumi Shop</span>
            </Link>
          </div>
          <nav className="flex items-center gap-4">
            <Link href="/">
              <Button variant="ghost" size="sm" className="gap-2">
                <ArrowLeft className="h-4 w-4" />
                Back to Dashboard
              </Button>
            </Link>
          </nav>
        </div>
      </header>

      <main className="flex-1 py-12 md:py-24">

        {/* Technical Architecture */}
        <section className="container mx-auto px-4 mb-24">
          <div className="flex flex-col md:flex-row items-center gap-4 mb-12">
            <div>
              <h2 className="text-3xl font-bold tracking-tight">System Architecture</h2>
              <p className="text-muted-foreground">Built on a robust microservices architecture</p>
            </div>
          </div>

          <div className="grid gap-8 md:grid-cols-2 lg:grid-cols-4">
            <ArchitecturalCard 
              icon={<LayoutDashboard className="h-6 w-6" />}
              title="Frontend"
              tech="Next.js 15 + React"
              description="A responsive dashboard with real-time WebSocket updates for provisioning logs and store status."
            />
            <ArchitecturalCard 
              icon={<Zap className="h-6 w-6" />}
              title="Backend"
              tech="FastAPI + Python"
              description="High-performance async API handling auth, orchestration logic, and Helm chart management."
            />
            <ArchitecturalCard 
              icon={<Box className="h-6 w-6" />}
              title="Orchestration"
              tech="Kubernetes + Helm"
              description="Each store runs in an isolated namespace with dedicated resources, quotas, and network policies."
            />
            <ArchitecturalCard 
              icon={<Database className="h-6 w-6" />}
              title="Persistence"
              tech="PostgreSQL + MariaDB"
              description="Reliable data storage for the platform and individual store instances."
            />
          </div>
        </section>

        {/* Key Features */}
        <section className=" py-24 mb-24">
          <div className="container mx-auto px-4">
            <div className="flex flex-col md:flex-row items-center gap-4 mb-12">
                <div>
                  <h2 className="text-3xl font-bold tracking-tight">Key Features</h2>
                  <p className="text-muted-foreground">Enterprise-grade capabilities out of the box</p>
                </div>
            </div>

            <div className="grid gap-6 md:grid-cols-3">
              <FeatureItem 
                title="Isolated Environments" 
                description="Every store is deployed to its own Kubernetes Namespace, ensuring complete isolation and security."
              />
              <FeatureItem 
                title="Automated Provisioning" 
                description="Zero-touch deployment using Helm charts. From click to ready-to-sell store in minutes."
              />
              <FeatureItem 
                title="Resource Management" 
                description="Smart resource quotas and limit ranges prevent noisy neighbors and ensure fair usage."
              />
              <FeatureItem 
                title="Real-time Feedback" 
                description="Watch the provisioning process happen live via WebSocket streaming logs."
              />
              <FeatureItem 
                title="Security First" 
                description="Network Policies (deny-by-default), non-root containers, and automated secret management."
              />
              <FeatureItem 
                title="Scalable Storage" 
                description="Persistent Volume Claims (PVCs) ensure data persists across pod restarts and updates."
              />
            </div>
          </div>
        </section>

        {/* Developer Profile
        <section className="container mx-auto px-4 pb-24 animate-in fade-in slide-in-from-bottom-8 duration-700 delay-300">
          <div className="rounded-2xl border bg-card text-card-foreground shadow-sm p-8 md:p-12">
            <div className="flex flex-col md:flex-row items-start md:items-center gap-8">
              <div className="flex-1">
                <h3 className="text-2xl font-semibold mb-2">Krishna Rathore</h3>
                <p className="text-muted-foreground text-lg mb-6 max-w-2xl">
                  I'm a passionate Full Stack Developer and Cloud Native enthusiast. 
                  This project demonstrates my expertise in building scalable platforms using Kubernetes, 
                  modern web frameworks, and microservices architecture.
                </p>
                
                <div className="flex flex-wrap gap-4">
                  <a href="https://krishnarathore12.github.io/" target="_blank" rel="noopener noreferrer">
                    <Button size="lg" className="gap-2 shadow-md hover:shadow-lg transition-all">
                      <Globe className="h-4 w-4" />
                      Visit Portfolio
                    </Button>
                  </a>
                  <a href="https://github.com/krishnarathore12" target="_blank" rel="noopener noreferrer">
                    <Button variant="outline" size="lg" className="gap-2">
                      <Github className="h-4 w-4" />
                      GitHub Profile
                    </Button>
                  </a>
                </div>
              </div>
            </div>
          </div>
        </section> */}
      </main>

       {/* Footer */}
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

function ArchitecturalCard({ icon, title, tech, description }: { icon: React.ReactNode, title: string, tech: string, description: string }) {
  return (
    <div className="rounded-xl border bg-card p-6 shadow-sm hover:shadow-md transition-shadow">
      <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary">
        {icon}
      </div>
      <h3 className="font-semibold text-lg mb-1">{title}</h3>
      <div className="text-xs font-mono text-primary mb-3 bg-primary/5 inline-block px-2 py-1 rounded">{tech}</div>
      <p className="text-sm text-muted-foreground leading-relaxed">
        {description}
      </p>
    </div>
  );
}

function FeatureItem({ title, description }: { title: string, description: string }) {
  return (
    <div className="flex gap-4">
      <div className="mt-1 h-2 w-2 shrink-0 rounded-full bg-primary" />
      <div>
        <h3 className="font-semibold text-base mb-1">{title}</h3>
        <p className="text-sm text-muted-foreground">
          {description}
        </p>
      </div>
    </div>
  );
}
