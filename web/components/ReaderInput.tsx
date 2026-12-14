"use client";

import { useEffect, useLayoutEffect, useRef, type ComponentPropsWithoutRef, type RefObject } from "react";

type Props = Omit<ComponentPropsWithoutRef<"input">, "value" | "defaultValue" | "onChange"> & {
  value: string | number;
  onValue: (value: string) => void;
  inputRef?: RefObject<HTMLInputElement | null>;
};

// The browser accepts text and slider changes as soon as it paints a field.
// Adopt that value once, before a parent re-render can reset it. Later changes
// (including clearing a filter or navigating back) belong to the caller.
export default function ReaderInput({ inputRef, value, onValue, ...props }: Props) {
  const local = useRef<HTMLInputElement>(null);
  const field = inputRef ?? local;
  const checked = useRef(false);
  useLayoutEffect(() => {
    if (checked.current || !field.current) return;
    checked.current = true;
    if (field.current.value !== String(value)) onValue(field.current.value);
  }, [field, value, onValue]);
  return <input {...props} ref={field} value={value} onChange={event => onValue(event.currentTarget.value)} />;
}

type SelectProps = Omit<ComponentPropsWithoutRef<"select">, "value" | "defaultValue" | "multiple" | "onChange"> & {
  value: string;
  onValue: (value: string) => void;
};

// Several menus drive URL state. Apply an early selection after the router
// has attached, without submitting a form or dispatching another change.
export function ReaderSelect({ value, onValue, ...props }: SelectProps) {
  const field = useRef<HTMLSelectElement>(null);
  const checked = useRef(false);
  // While a URL update is pending the old props can still render. Leave the
  // native picker alone until the actual selection changes, or an async
  // edition load finishes and the picker needs to show the verified result.
  const previous = useRef({ value, disabled: props.disabled });
  useLayoutEffect(() => {
    const last = previous.current;
    if (field.current && (last.value !== value || (last.disabled && !props.disabled))) {
      field.current.value = value;
    }
    previous.current = { value, disabled: props.disabled };
  }, [value, props.disabled]);
  useEffect(() => {
    const element = field.current;
    if (checked.current || !element) return;
    checked.current = true;
    const selected = element.value;
    if (selected !== value && element.selectedIndex !== -1) {
      queueMicrotask(() => { if (element.isConnected && element.value === selected) onValue(selected); });
    }
  }, [value, onValue]);
  return <select {...props} ref={field} defaultValue={value} onChange={event => onValue(event.currentTarget.value)} />;
}
