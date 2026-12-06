import type { Metadata } from 'next';
import { Geist, Geist_Mono, Inter } from 'next/font/google';
import './globals.css';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { ConnectionStatus } from '@/components/ConnectionStatus';
import { ToastProvider } from '@/components/ToastProvider';
import { EditorSessionProvider } from '@/components/EditorSessionProvider';
import { UpdateStatusProvider } from '@/components/UpdateStatusProvider';
import { AgentNotifications } from '@/components/notifications/AgentNotifications';
import { UpdateBlocker, UpdateOverlay } from '@/components/update-overlay/UpdateOverlay';
import { cn } from '@/lib/utils';

const inter = Inter({ subsets: ['latin'], variable: '--font-sans' });

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

export const metadata: Metadata = {
  title: '繋',
  description: 'AI時代の統合開発マネージャー - Claude と人間のシームレスな協働開発を実現',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={cn('font-sans', inter.variable)}>
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased`}>
        <ThemeProvider>
          <UpdateStatusProvider>
            <UpdateBlocker>
              {children}
              <ConnectionStatus />
              <EditorSessionProvider />
              <AgentNotifications />
            </UpdateBlocker>
            <UpdateOverlay />
            <ToastProvider />
          </UpdateStatusProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
