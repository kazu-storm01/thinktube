import { useId, useState, useRef } from 'react';
import { CloseMark } from './IconMarks';

interface Props {
  value: string; // comma-separated
  onChange: (value: string) => void;
  suggestions: string[];
  placeholder?: string;
  ariaLabel?: string;
}

export default function TagInput({ value, onChange, suggestions, placeholder = 'タグを入力...', ariaLabel = 'タグ' }: Props) {
  const tags = value ? value.split(',').map(t => t.trim()).filter(Boolean) : [];
  const [input, setInput] = useState('');
  const [showDropdown, setShowDropdown] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const listboxId = useId();

  const filtered = suggestions.filter(
    s => s.toLowerCase().includes(input.toLowerCase()) && !tags.includes(s)
  );

  const addTag = (tag: string) => {
    const trimmed = tag.trim();
    if (!trimmed || tags.includes(trimmed)) { setInput(''); return; }
    onChange([...tags, trimmed].join(', '));
    setInput('');
    setShowDropdown(false);
    setActiveIndex(-1);
  };

  const removeTag = (index: number) => {
    onChange(tags.filter((_, i) => i !== index).join(', '));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      if (activeIndex >= 0 && filtered[activeIndex]) {
        addTag(filtered[activeIndex]);
      } else if (input.trim()) {
        addTag(input);
      }
    } else if (e.key === 'Backspace' && !input) {
      removeTag(tags.length - 1);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex(i => Math.min(i + 1, filtered.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex(i => Math.max(i - 1, -1));
    } else if (e.key === 'Escape') {
      setShowDropdown(false);
      setActiveIndex(-1);
    }
  };

  return (
    <div className="tag-input-wrap">
      <div
        className="tag-input-field"
        onClick={() => { inputRef.current?.focus(); setShowDropdown(true); }}
      >
        {tags.map((tag, i) => (
          <span key={tag} className="tag-input-pill">
            {tag}
            <button
              type="button"
              className="tag-input-pill-remove"
              onClick={e => { e.stopPropagation(); removeTag(i); }}
              aria-label={`${tag}を削除`}
            ><CloseMark size={16} /></button>
          </span>
        ))}
        <input
          ref={inputRef}
          className="tag-input-text"
          value={input}
          onChange={e => { setInput(e.target.value); setShowDropdown(true); setActiveIndex(-1); }}
          onKeyDown={handleKeyDown}
          onFocus={() => setShowDropdown(true)}
          onBlur={() => setTimeout(() => { setShowDropdown(false); setActiveIndex(-1); }, 150)}
          placeholder={tags.length === 0 ? placeholder : ''}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={showDropdown && filtered.length > 0}
          aria-controls={listboxId}
          aria-activedescendant={activeIndex >= 0 ? `${listboxId}-${activeIndex}` : undefined}
          aria-label={ariaLabel}
        />
      </div>
      {showDropdown && filtered.length > 0 && (
        <ul id={listboxId} className="tag-input-dropdown" role="listbox">
          {filtered.map((s, i) => (
            <li
              id={`${listboxId}-${i}`}
              key={s}
              className={`tag-input-dropdown-item${i === activeIndex ? ' active' : ''}`}
              onMouseDown={() => addTag(s)}
              role="option"
              aria-selected={i === activeIndex}
            >
              {s}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
