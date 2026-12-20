import Link from "next/link";

export default function LegalPage({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-[#07061a] px-4 py-8 text-[#f4f2ff] sm:px-6">
      <div className="mx-auto max-w-3xl">
        <header className="mb-10 border-b border-white/10 pb-5">
          <Link href="/" className="text-xl font-extrabold tracking-tight text-white">
            Maestra<span className="text-violet-400">Vibe</span>
          </Link>
          <p className="mt-2 text-sm text-slate-400">Legal information</p>
        </header>

        <main>
          <p className="text-xs text-slate-400">Last updated: December 20, 2026</p>
          <h1 className="mt-3 text-3xl font-bold tracking-tight text-white">{title}</h1>
          <article className="mt-8 space-y-7 text-sm leading-7 text-slate-300">
            {children}
          </article>
        </main>

        <footer className="mt-12 flex flex-wrap gap-5 border-t border-white/10 pt-6 text-sm text-violet-300">
          <Link href="/" className="hover:text-white">Home</Link>
          <Link href="/terms" className="hover:text-white">Terms of Service</Link>
          <Link href="/privacy" className="hover:text-white">Privacy Policy</Link>
        </footer>
      </div>
    </div>
  );
}