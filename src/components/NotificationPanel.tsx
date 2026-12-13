import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Bell, CheckCheck, ShieldAlert, Bot, FileText, Package } from 'lucide-react';
import { NotificationItem } from '../types';

interface NotificationPanelProps {
  isOpen: boolean;
  notifications: NotificationItem[];
  onMarkAllRead: () => void;
  onClose: () => void;
}

export const NotificationPanel: React.FC<NotificationPanelProps> = ({
  isOpen,
  notifications,
  onMarkAllRead,
  onClose,
}) => {
  const iconFor = (type: NotificationItem['type']) => {
    switch (type) {
      case 'security':
        return <ShieldAlert className="w-4 h-4 text-[#FF5368]" />;
      case 'quotation':
        return <FileText className="w-4 h-4 text-[#FFB547]" />;
      case 'inventory':
        return <Package className="w-4 h-4 text-[#22C98A]" />;
      default:
        return <Bot className="w-4 h-4 text-[#00D5FF]" />;
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0, y: 8, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 6, scale: 0.97 }}
          transition={{ duration: 0.16 }}
          className="absolute right-0 mt-2 w-80 sm:w-96 rounded-2xl border border-[#397BFF]/25 bg-[#0C1324]/95 backdrop-blur-xl shadow-2xl z-50 overflow-hidden"
        >
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-[#00D5FF]" />
              <span className="text-sm font-semibold text-[#F5F7FF]">Notifications</span>
            </div>
            <button
              onClick={() => {
                onMarkAllRead();
                onClose();
              }}
              className="inline-flex items-center gap-1 text-xs text-[#00D5FF] hover:underline"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              Mark all read
            </button>
          </div>
          <div className="max-h-80 overflow-y-auto divide-y divide-white/5">
            {notifications.map((n) => (
              <div
                key={n.id}
                className={`flex items-start gap-3 p-3.5 transition-colors hover:bg-white/5 ${
                  !n.read ? 'bg-[#397BFF]/5' : ''
                }`}
              >
                <div className="mt-0.5 rounded-lg bg-white/5 p-2">{iconFor(n.type)}</div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-[#F5F7FF] truncate">{n.title}</p>
                    <span className="text-[10px] text-[#9AA9C2] shrink-0">{n.time}</span>
                  </div>
                  <p className="mt-1 text-xs text-[#9AA9C2] leading-snug">{n.description}</p>
                </div>
                {!n.read && <span className="mt-1.5 h-2 w-2 rounded-full bg-[#00D5FF]" />}
              </div>
            ))}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
