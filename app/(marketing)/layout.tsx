import type { Metadata } from 'next';
import { LanguageProvider } from '@/components/marketing/language-context';

export const metadata: Metadata = {
  title: 'Avril — Agentic Business OS',
  description:
    'One office to organize, direct, and operate teams of agents — for companies you are starting and companies already running.',
};

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return (
    <LanguageProvider>
      <div className="avril-marketing min-h-screen font-sans text-foreground antialiased">{children}</div>
    </LanguageProvider>
  );
}
