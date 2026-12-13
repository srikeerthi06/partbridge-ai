import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Send, Bot, User, ShieldCheck, Paperclip, Sparkles, Factory } from 'lucide-react';
import { AgentStatusStage, ChatMessage } from '../types';
import { useApp } from '../context/AppContext';

interface ChatInterfaceProps {
  initialQuery?: string;
  onStatusChange: (stage: AgentStatusStage) => void;
}

const DEFAULT_CONVERSATION: ChatMessage[] = [
  {
    id: 'msg-1',
    sender: 'buyer',
    senderLabel: 'BUYER',
    text: 'I need 20 SKF 6205 bearings.',
    timestamp: '09:55:01 IST',
  },
  {
    id: 'msg-2',
    sender: 'buyer-ai',
    senderLabel: 'BUYER AI',
    text: 'I understood your requirement (Part: SKF-6205, Qty: 20). Searching the supplier network through the Security Gateway.',
    timestamp: '09:55:02 IST',
    badge: 'Intent Parsed',
  },
  {
    id: 'msg-3',
    sender: 'buyer-ai',
    senderLabel: 'BUYER AI',
    text: 'Found 3 matching supplier agents in the demo network.',
    timestamp: '09:55:04 IST',
    badge: '3 Agents Matched',
  },
  {
    id: 'msg-4',
    sender: 'supplier-agent',
    senderLabel: 'SUPPLIER AGENT A (BharatForge)',
    text: '25 pieces available in Chennai demo snapshot. Demo price: ₹450 per piece.',
    timestamp: '09:55:05 IST',
    badge: 'Demo Stock Match',
  },
  {
    id: 'msg-5',
    sender: 'supplier-agent',
    senderLabel: 'SUPPLIER AGENT B (PrecisionTech)',
    text: '35 pieces available in Pune demo snapshot. Demo price: ₹430 per piece.',
    timestamp: '09:55:06 IST',
    badge: 'Lowest Demo Price',
  },
  {
    id: 'msg-6',
    sender: 'supplier-agent',
    senderLabel: 'SUPPLIER AGENT C (Deccan Spares)',
    text: 'Only 8 pieces available. Partial stock flagged for human follow-up.',
    timestamp: '09:55:07 IST',
    badge: 'Partial Stock',
  },
  {
    id: 'msg-7',
    sender: 'buyer-ai',
    senderLabel: 'BUYER AI',
    text: 'Here are the matching supplier responses. Please review the options in your Supplier Response cards or request a simulated quotation.',
    timestamp: '09:55:08 IST',
    badge: 'Comparison Ready',
  },
];

export const ChatInterface: React.FC<ChatInterfaceProps> = ({
  initialQuery = '',
  onStatusChange,
}) => {
  const { submitBuyerEnquiry, inventory } = useApp();
  const [messages, setMessages] = useState<ChatMessage[]>(DEFAULT_CONVERSATION);
  const [input, setInput] = useState(initialQuery);
  const [attachmentName, setAttachmentName] = useState<string | undefined>(undefined);
  const [isRunning, setIsRunning] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (initialQuery) setInput(initialQuery);
  }, [initialQuery]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  const timeNow = () => new Date().toLocaleTimeString('en-IN', { hour12: false }) + ' IST';

  const runSimulation = (promptText: string, fileLabel?: string) => {
    if (!promptText.trim() || isRunning) return;
    setIsRunning(true);

    const qtyMatch = promptText.match(/\b(\d{1,4})\b/);
    const quantity = qtyMatch ? Math.max(1, parseInt(qtyMatch[1], 10)) : 10;

    // Detect matching part from inventory for realistic deterministic reply
    const matchedItem = inventory.find(
      (i) =>
        promptText.toLowerCase().includes(i.partNumber.toLowerCase()) ||
        promptText.toLowerCase().includes(i.brand.toLowerCase()) ||
        promptText.toLowerCase().includes(i.category.toLowerCase().split(' ')[0])
    );

    const detectedPart = matchedItem?.partNumber ?? 'IND-SPARE-740';
    const basePrice = matchedItem?.unitPrice ?? 1250;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      sender: 'buyer',
      senderLabel: 'BUYER',
      text: promptText.trim(),
      timestamp: timeNow(),
      attachmentName: fileLabel,
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setAttachmentName(undefined);
    onStatusChange('Understanding');

    setTimeout(() => {
      onStatusChange('Searching');
      setMessages((prev) => [
        ...prev,
        {
          id: `ai1-${Date.now()}`,
          sender: 'buyer-ai',
          senderLabel: 'BUYER AI',
          text: `I understood your requirement (Target: ${detectedPart}, Qty: ${quantity}${
            fileLabel ? `, visual ref: ${fileLabel}` : ''
          }). Searching the supplier network via Security Gateway.`,
          timestamp: timeNow(),
          badge: 'Understanding',
        },
      ]);
    }, 650);

    setTimeout(() => {
      onStatusChange('Contacting suppliers');
      setMessages((prev) => [
        ...prev,
        {
          id: `gw-${Date.now()}`,
          sender: 'gateway',
          senderLabel: 'SECURITY GATEWAY',
          text: `Authenticated BUY-AGT-001 • Validated RFQ payload • Dispatched to 3 matching supplier agents.`,
          timestamp: timeNow(),
          badge: 'Policy Checked',
        },
      ]);
    }, 1450);

    setTimeout(() => {
      onStatusChange('Comparing responses');
      const qtyA = matchedItem ? matchedItem.availableQuantity : quantity + 5;
      const qtyB = quantity + 15;
      const qtyC = Math.max(2, Math.floor(quantity * 0.45));

      setMessages((prev) => [
        ...prev,
        {
          id: `sa-${Date.now()}`,
          sender: 'supplier-agent',
          senderLabel: 'SUPPLIER AGENT A (BharatForge)',
          text: `${qtyA} pieces available in demo catalogue. Demo price: ₹${basePrice.toLocaleString()} per piece.`,
          timestamp: timeNow(),
          badge: 'Demo Inventory',
        },
        {
          id: `sb-${Date.now()}`,
          sender: 'supplier-agent',
          senderLabel: 'SUPPLIER AGENT B (PrecisionTech)',
          text: `${qtyB} pieces available in demo catalogue. Demo price: ₹${Math.round(
            basePrice * 0.96
          ).toLocaleString()} per piece.`,
          timestamp: timeNow(),
          badge: 'Best Demo Rate',
        },
        {
          id: `sc-${Date.now()}`,
          sender: 'supplier-agent',
          senderLabel: 'SUPPLIER AGENT C (Deccan Spares)',
          text: `Only ${qtyC} pieces available. Remainder requires human lead-time confirmation.`,
          timestamp: timeNow(),
          badge: 'Partial Stock',
        },
      ]);
    }, 2400);

    setTimeout(() => {
      submitBuyerEnquiry({
        partQuery: promptText.trim(),
        partNumber: detectedPart,
        quantity,
        specifications: matchedItem?.specifications || 'Submitted via Buyer AI Agent Chat',
        imageAttachmentName: fileLabel,
      });
      onStatusChange('Completed');
      setMessages((prev) => [
        ...prev,
        {
          id: `done-${Date.now()}`,
          sender: 'buyer-ai',
          senderLabel: 'BUYER AI',
          text: `Completed comparison for ${detectedPart}. Simulated enquiry logged to My Enquiries & Supplier Responses.`,
          timestamp: timeNow(),
          badge: 'Completed (Demo)',
        },
      ]);
      setIsRunning(false);
    }, 3200);
  };

  const quickPrompts = [
    'Need 20 SKF 6205 bearings for an industrial motor.',
    'Looking for 10 Siemens 3RT2026-1AP00 25A contactors.',
    'Need 12 SMC CDQ2B40-50DZ pneumatic cylinders.',
  ];

  return (
    <div className="flex flex-col h-[580px] rounded-2xl border border-[#397BFF]/25 bg-[#0C1324]/85 backdrop-blur-xl overflow-hidden">
      <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between bg-[#111B30]/70">
        <div className="flex items-center gap-2.5">
          <Sparkles className="w-4 h-4 text-[#00D5FF]" />
          <span className="text-sm font-semibold text-[#F5F7FF]">
            Buyer AI Autonomous Negotiation Channel
          </span>
        </div>
        <span className="rounded-full border border-[#FFB547]/35 bg-[#FFB547]/10 px-2.5 py-0.5 text-[10px] font-mono-tech text-[#FFB547]">
          DETERMINISTIC DEMO
        </span>
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3.5">
        <AnimatePresence initial={false}>
          {messages.map((msg) => {
            const isBuyer = msg.sender === 'buyer';
            const isGateway = msg.sender === 'gateway';
            const isSupplier = msg.sender === 'supplier-agent';

            return (
              <motion.div
                key={msg.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                className={`flex ${isBuyer ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-3 border ${
                    isBuyer
                      ? 'bg-[#397BFF]/20 border-[#397BFF]/45 text-[#F5F7FF]'
                      : isGateway
                      ? 'bg-[#22C98A]/10 border-[#22C98A]/35 text-[#F5F7FF]'
                      : isSupplier
                      ? 'bg-[#875BFF]/15 border-[#875BFF]/35 text-[#F5F7FF]'
                      : 'bg-[#111B30]/95 border-[#00D5FF]/30 text-[#F5F7FF]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3 mb-1">
                    <div className="flex items-center gap-1.5 text-[11px] font-mono-tech font-semibold">
                      {isBuyer ? (
                        <User className="w-3.5 h-3.5 text-[#397BFF]" />
                      ) : isGateway ? (
                        <ShieldCheck className="w-3.5 h-3.5 text-[#22C98A]" />
                      ) : isSupplier ? (
                        <Factory className="w-3.5 h-3.5 text-[#875BFF]" />
                      ) : (
                        <Bot className="w-3.5 h-3.5 text-[#00D5FF]" />
                      )}
                      <span
                        className={
                          isBuyer
                            ? 'text-[#397BFF]'
                            : isGateway
                            ? 'text-[#22C98A]'
                            : isSupplier
                            ? 'text-[#B197FF]'
                            : 'text-[#00D5FF]'
                        }
                      >
                        {msg.senderLabel}
                      </span>
                    </div>
                    {msg.badge && (
                      <span className="rounded-md bg-white/10 px-1.5 py-0.5 text-[10px] font-mono-tech text-[#9AA9C2]">
                        {msg.badge}
                      </span>
                    )}
                  </div>
                  <p className="text-xs sm:text-sm leading-relaxed">{msg.text}</p>
                  {msg.attachmentName && (
                    <p className="mt-1.5 inline-flex items-center gap-1 rounded-lg bg-white/10 px-2 py-0.5 text-[11px] text-[#00D5FF]">
                      <Paperclip className="w-3 h-3" />
                      {msg.attachmentName}
                    </p>
                  )}
                  <p className="mt-1.5 text-[10px] font-mono-tech text-[#9AA9C2]">{msg.timestamp}</p>
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>

      {/* Quick Prompts */}
      <div className="px-4 py-2 border-t border-white/5 bg-[#090F1E] flex flex-wrap gap-2">
        {quickPrompts.map((qp) => (
          <button
            key={qp}
            disabled={isRunning}
            onClick={() => runSimulation(qp)}
            className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-[#9AA9C2] hover:text-white hover:border-[#00D5FF]/40 transition-colors disabled:opacity-50 cursor-pointer"
          >
            {qp}
          </button>
        ))}
      </div>

      {/* Input Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          runSimulation(input, attachmentName);
        }}
        className="p-3.5 border-t border-white/10 bg-[#111B30]/80 flex items-center gap-2.5"
      >
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) setAttachmentName(file.name);
          }}
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          title="Attach spare-part reference image"
          aria-label="Attach spare-part image"
          className="rounded-xl border border-white/10 bg-[#0C1324] p-2.5 text-[#9AA9C2] hover:text-[#00D5FF] transition-colors cursor-pointer"
        >
          <Paperclip className="w-4 h-4" />
        </button>
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={
            attachmentName
              ? `Attached: ${attachmentName} — Describe part & qty...`
              : 'Describe spare part, model number & quantity (e.g. 20 SKF 6205)...'
          }
          className="flex-1 rounded-xl border border-white/10 bg-[#0C1324] px-3.5 py-2.5 text-sm text-[#F5F7FF] placeholder-[#9AA9C2]/70 focus:border-[#00D5FF] focus:outline-none"
        />
        <button
          type="submit"
          disabled={isRunning || !input.trim()}
          className="glow-button inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#397BFF] to-[#00D5FF] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50 cursor-pointer"
        >
          <Send className="w-4 h-4" />
          <span className="hidden sm:inline">{isRunning ? 'Running...' : 'Ask Buyer AI'}</span>
        </button>
      </form>
    </div>
  );
};
