'use client';

import type { PolymarketTopic, TopicCategory } from '@doomorbloom/shared';
import {
  Activity,
  AlertTriangle,
  Check,
  ChevronDown,
  Flame,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CompositionEvent,
  type FocusEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { formatCompactUsd, formatTimeAgo } from '@/lib/format';

interface TopicComboboxProps {
  value: string;
  onChange: (nextTopic: string, fromSelection?: boolean) => void;
  onBlurValidation: () => void;
  invalid: boolean;
  topics: PolymarketTopic[];
  topTopics: PolymarketTopic[];
  updatedAt?: string;
  source?: string;
  isLoading: boolean;
  isRefreshing: boolean;
  onRefresh: () => void;
  inputRef?: RefObject<HTMLInputElement | null>;
}

const CATEGORY_COLORS: Record<TopicCategory, string> = {
  Macro: 'bg-[var(--solar)]',
  Crypto: 'bg-[var(--lilac)]',
  'Tech & AI': 'bg-[var(--sky)]',
  Politics: 'bg-[var(--peach)]',
  Geopolitics: 'bg-[var(--doom-soft)]',
  Business: 'bg-[var(--bloom-soft)]',
  Culture: 'bg-[var(--pink)]',
  Sports: 'bg-[var(--peach-soft)]',
  Markets: 'bg-[var(--surface-muted)]',
};

export function TopicCombobox({
  value,
  onChange,
  onBlurValidation,
  invalid,
  topics,
  topTopics,
  updatedAt,
  source,
  isLoading,
  isRefreshing,
  onRefresh,
  inputRef: externalInputRef,
}: TopicComboboxProps) {
  const internalInputRef = useRef<HTMLInputElement | null>(null);
  const inputRef = externalInputRef ?? internalInputRef;
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const lastCompositionEndRef = useRef<number | null>(null);

  const listboxId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [filterActive, setFilterActive] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [flipUp, setFlipUp] = useState(false);

  const trimmedValue = value.trim();
  const normalizedQuery = trimmedValue.toLowerCase();

  const matchedTopic = useMemo(
    () => topics.find((t) => t.topic.toLowerCase() === normalizedQuery) ?? null,
    [normalizedQuery, topics],
  );

  const filteredTopics = useMemo(() => {
    if (!filterActive || normalizedQuery.length === 0) {
      return topics;
    }

    const prefixMatches: PolymarketTopic[] = [];
    const nameMatches: PolymarketTopic[] = [];
    const contextMatches: PolymarketTopic[] = [];

    for (const item of topics) {
      const nameLower = item.topic.toLowerCase();
      if (nameLower.startsWith(normalizedQuery)) {
        prefixMatches.push(item);
        continue;
      }
      if (nameLower.includes(normalizedQuery)) {
        nameMatches.push(item);
        continue;
      }
      const contextHaystack = `${item.category} ${item.summary} ${item.sampleMarkets.join(' ')}`.toLowerCase();
      if (contextHaystack.includes(normalizedQuery)) {
        contextMatches.push(item);
      }
    }

    return [...prefixMatches, ...nameMatches, ...contextMatches];
  }, [filterActive, normalizedQuery, topics]);

  const hasExactMatch = Boolean(matchedTopic);
  const showCustomOption = filterActive && trimmedValue.length >= 2 && !hasExactMatch;
  const totalSelectableCount = filteredTopics.length + (showCustomOption ? 1 : 0);

  useEffect(() => {
    if (!isOpen) return;
    const updatePlacement = () => {
      const rect = wrapperRef.current?.getBoundingClientRect();
      if (!rect) return;
      const spaceBelow = window.innerHeight - rect.bottom;
      const spaceAbove = rect.top;
      setFlipUp(spaceBelow < 280 && spaceAbove > spaceBelow);
    };
    updatePlacement();
    window.addEventListener('resize', updatePlacement, { passive: true });
    return () => window.removeEventListener('resize', updatePlacement);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (!wrapperRef.current?.contains(e.target as Node)) {
        setIsOpen(false);
        setFilterActive(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || activeIndex < 0) return;
    optionRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, isOpen]);

  const openDropdown = (enableFilter: boolean) => {
    setIsOpen(true);
    setFilterActive(enableFilter);
    const currentIdx = topics.findIndex(
      (t) => t.topic.toLowerCase() === value.trim().toLowerCase(),
    );
    setActiveIndex(enableFilter ? (filteredTopics.length > 0 ? 0 : -1) : currentIdx);
  };

  const selectTopic = (nextTopic: string) => {
    onChange(nextTopic, true);
    onBlurValidation();
    setIsOpen(false);
    setFilterActive(false);
    setActiveIndex(-1);
  };

  const handleCompositionEnd = (e: CompositionEvent<HTMLInputElement>) => {
    lastCompositionEndRef.current = e.timeStamp;
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isOpen) {
        openDropdown(false);
        return;
      }
      if (totalSelectableCount === 0) return;
      setActiveIndex((prev) => (prev + 1 < totalSelectableCount ? prev + 1 : 0));
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen) {
        openDropdown(false);
        return;
      }
      if (totalSelectableCount === 0) return;
      setActiveIndex((prev) => (prev > 0 ? prev - 1 : totalSelectableCount - 1));
      return;
    }

    if (e.key === 'Escape' && isOpen) {
      e.preventDefault();
      e.stopPropagation();
      setIsOpen(false);
      setFilterActive(false);
      setActiveIndex(-1);
      return;
    }

    if (e.key === 'Enter' && isOpen) {
      if (e.nativeEvent.isComposing) return;
      if (
        lastCompositionEndRef.current !== null &&
        Math.abs(e.timeStamp - lastCompositionEndRef.current) < 50
      ) {
        return;
      }

      if (activeIndex >= 0 && activeIndex < filteredTopics.length) {
        e.preventDefault();
        selectTopic(filteredTopics[activeIndex].topic);
        return;
      }
      if (showCustomOption && activeIndex === filteredTopics.length) {
        e.preventDefault();
        selectTopic(trimmedValue);
        return;
      }
      setIsOpen(false);
      setFilterActive(false);
    }
  };

  const handleWrapperBlur = (e: FocusEvent<HTMLDivElement>) => {
    const nextFocused = e.relatedTarget as Node | null;
    if (nextFocused && wrapperRef.current?.contains(nextFocused)) {
      return;
    }
    setIsOpen(false);
    setFilterActive(false);
    setActiveIndex(-1);
    onBlurValidation();
  };

  const activeOptionId =
    isOpen && activeIndex >= 0 && activeIndex < totalSelectableCount
      ? `${listboxId}-opt-${activeIndex}`
      : undefined;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor="thesis-topic" className="font-display text-sm font-extrabold tracking-tight">
          1. Pick a market topic <span aria-hidden="true">*</span>
        </label>

        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--ink-muted)]">
          <span className="inline-flex items-center gap-1 rounded-full border-[1.5px] border-[#141414] bg-[var(--surface-muted)] px-2.5 py-0.5 tabular-nums">
            <Activity className="h-3 w-3 text-[#15803d]" aria-hidden="true" />
            {isLoading
              ? 'Scanning…'
              : `${topics.length} live${updatedAt ? ` · ${formatTimeAgo(updatedAt)}` : ''}`}
          </span>
          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            aria-label="Refresh topics from Polymarket"
            title={
              source === 'llm+gamma'
                ? 'Topics analyzed from Polymarket markets with AI'
                : 'Refresh live Polymarket topics'
            }
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-[1.5px] border-[#141414] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--solar)] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3 w-3 ${isRefreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {/* Editable ARIA Combobox */}
      <div ref={wrapperRef} onBlur={handleWrapperBlur} className="relative mt-2">
        <div
          className={`flex items-stretch overflow-hidden rounded-[18px] border-[2.5px] border-[#141414] bg-[var(--surface)] shadow-[3px_3px_0_#141414] ${
            invalid ? 'border-[#b91c1c] bg-[#fff1f2]' : ''
          }`}
        >
          <input
            ref={inputRef}
            id="thesis-topic"
            name="topic"
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={isOpen}
            aria-controls={listboxId}
            aria-activedescendant={activeOptionId}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="done"
            required
            minLength={2}
            maxLength={100}
            value={value}
            onFocus={() => {
              if (!isOpen) openDropdown(false);
            }}
            onClick={() => {
              if (!isOpen) openDropdown(false);
            }}
            onChange={(e) => {
              onChange(e.target.value, false);
              if (!isOpen) setIsOpen(true);
              setFilterActive(true);
              setActiveIndex(0);
            }}
            onCompositionEnd={handleCompositionEnd}
            onKeyDown={handleKeyDown}
            aria-invalid={invalid ? 'true' : 'false'}
            aria-describedby={invalid ? 'topic-error' : undefined}
            placeholder="Search or type a topic (e.g. Fed Rates, Bitcoin)"
            className="min-h-[48px] min-w-0 flex-1 bg-transparent px-4 py-2 text-base font-bold text-[var(--ink)] placeholder:font-medium placeholder:text-[#6b655d] focus:outline-none"
          />

          <button
            type="button"
            tabIndex={-1}
            aria-label={isOpen ? 'Close topics dropdown' : 'Open topics dropdown'}
            aria-expanded={isOpen}
            aria-controls={listboxId}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (isOpen) {
                setIsOpen(false);
                setFilterActive(false);
                setActiveIndex(-1);
              } else {
                openDropdown(false);
                inputRef.current?.focus();
              }
            }}
            className="flex min-h-[48px] min-w-[48px] cursor-pointer items-center justify-center border-s-[2.5px] border-[#141414] bg-[var(--solar-soft)] px-3 text-[var(--ink)] hover:bg-[var(--solar)]"
          >
            <ChevronDown
              className={`h-4 w-4 transition-transform duration-150 ${isOpen ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>
        </div>

        {/* Dropdown Listbox */}
        {isOpen && (
          <div
            id={listboxId}
            role="listbox"
            aria-label="Polymarket conviction topics"
            className={`absolute inset-x-0 z-40 max-h-[min(20rem,46dvh)] overflow-y-auto rounded-[20px] border-[2.5px] border-[#141414] bg-[var(--surface)] p-1.5 shadow-[5px_5px_0_#141414] ${
              flipUp ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
            }`}
          >
            {filteredTopics.length === 0 && !showCustomOption ? (
              <div className="px-3 py-2.5 text-xs font-semibold text-[var(--ink-muted)]">
                No matching topics. Keep typing (2+ chars) for a custom topic.
              </div>
            ) : (
              <div className="space-y-1">
                {filteredTopics.map((item, idx) => {
                  const isSelected = item.topic.toLowerCase() === normalizedQuery;
                  const isActive = idx === activeIndex;
                  const badgeBg = CATEGORY_COLORS[item.category] ?? 'bg-[var(--surface-muted)]';

                  return (
                    <button
                      key={item.topic}
                      ref={(el) => {
                        optionRefs.current[idx] = el;
                      }}
                      id={`${listboxId}-opt-${idx}`}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => selectTopic(item.topic)}
                      className={`flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left transition-colors ${
                        isActive
                          ? 'bg-[var(--solar)]'
                          : isSelected
                            ? 'bg-[var(--bloom-soft)]'
                            : 'hover:bg-[var(--surface-muted)]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-bold text-[var(--ink)]">
                            {item.topic}
                          </span>
                          {isSelected && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                        </div>
                        {item.summary && (
                          <p className="truncate text-[11px] font-medium text-[var(--ink-muted)]">
                            {item.summary}
                          </p>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {item.marketCount > 0 && (
                          <span className="hidden font-mono text-[10px] font-bold text-[var(--ink-muted)] sm:inline">
                            {item.marketCount} mkts
                          </span>
                        )}
                        <span
                          className={`rounded-full border-[1.5px] border-[#141414] px-2 py-0.5 text-[10px] font-bold leading-none ${badgeBg}`}
                        >
                          {item.category}
                        </span>
                      </div>
                    </button>
                  );
                })}

                {showCustomOption && (
                  <button
                    ref={(el) => {
                      optionRefs.current[filteredTopics.length] = el;
                    }}
                    id={`${listboxId}-opt-${filteredTopics.length}`}
                    type="button"
                    role="option"
                    aria-selected={false}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setActiveIndex(filteredTopics.length)}
                    onClick={() => selectTopic(trimmedValue)}
                    className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm font-bold ${
                      activeIndex === filteredTopics.length
                        ? 'bg-[var(--solar)]'
                        : 'bg-[var(--surface-muted)] hover:bg-[var(--solar)]'
                    }`}
                  >
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">&ldquo;{trimmedValue}&rdquo;</span>
                    </span>
                    <span className="shrink-0 rounded-full border-[1.5px] border-[#141414] bg-[var(--surface)] px-2 py-0.5 text-[10px] font-bold leading-none">
                      Custom
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {invalid && (
        <p
          id="topic-error"
          className="mt-1.5 flex items-center gap-1.5 text-xs font-bold text-[#991b1b]"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Enter at least 2 characters.
        </p>
      )}

      {/* Top 5 Quick-Pick Pill Chips */}
      <div className="mt-2.5 flex flex-wrap gap-1.5" aria-label="Trending Polymarket topics">
        {topTopics.slice(0, 5).map((item, idx) => {
          const active = normalizedQuery === item.topic.toLowerCase();
          return (
            <button
              key={item.topic}
              type="button"
              aria-pressed={active}
              onClick={() => selectTopic(item.topic)}
              className={`nb-pill-chip ${
                active
                  ? 'bg-[var(--solar)]'
                  : 'bg-[var(--surface)] hover:bg-[var(--peach-soft)]'
              }`}
            >
              {idx === 0 && <Flame className="h-3 w-3 text-[#c2410c]" aria-hidden="true" />}
              {item.topic}
            </button>
          );
        })}
      </div>

      {/* Live Polymarket Pulse for Selected Topic */}
      {matchedTopic && (
        <div className="nb-card-inset mt-3 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`rounded-full border-[1.5px] border-[#141414] px-2 py-0.5 text-[10px] font-extrabold uppercase leading-none ${
                  CATEGORY_COLORS[matchedTopic.category] ?? 'bg-[var(--surface-muted)]'
                }`}
              >
                {matchedTopic.category}
              </span>
              {matchedTopic.marketCount > 0 && (
                <span className="font-mono text-[11px] font-bold text-[var(--ink)] tabular-nums">
                  {matchedTopic.marketCount} live markets
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 font-mono text-[11px] font-bold text-[var(--ink-muted)] tabular-nums">
              {matchedTopic.volume24hr > 0 && (
                <span>24h Vol {formatCompactUsd(matchedTopic.volume24hr)}</span>
              )}
              {matchedTopic.liquidity > 0 && (
                <span className="hidden sm:inline">
                  · Liq {formatCompactUsd(matchedTopic.liquidity)}
                </span>
              )}
            </div>
          </div>

          {matchedTopic.summary && (
            <p className="mt-1.5 line-clamp-2 text-xs font-medium text-[var(--ink-muted)]">
              {matchedTopic.summary}
            </p>
          )}

          {matchedTopic.sampleMarkets.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {matchedTopic.sampleMarkets.slice(0, 2).map((q) => (
                <span
                  key={q}
                  className="inline-flex max-w-full items-center gap-1 truncate rounded-full border border-[#141414]/30 bg-[var(--surface)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink)]"
                >
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#16a34a]" />
                  <span className="truncate">{q}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
