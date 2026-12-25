import { X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  AGY_EFFORTS,
  agyEffortCommand,
  agyModelCommand,
  fetchAgyModels,
  matchAgyModel,
  type AgyEffort,
  type AgyModelOption,
} from "../lib/agyLaunch.ts";
import { useT } from "../lib/i18n.ts";
import { useMachineApi } from "../lib/machineContext.tsx";
import { pillModel } from "../lib/modelName.ts";
import { usePhoneSheetBack } from "../lib/sheetHistory.ts";
import {
  COMPOSER_MENU_CLOSE_CLS, COMPOSER_MENU_CLS, COMPOSER_MENU_HINT_CLS, COMPOSER_MENU_ITEM_CLS, COMPOSER_MENU_MAIN_CLS,
  COMPOSER_MODEL_ID_CLS, COMPOSER_MODEL_NAMED_CLS, COMPOSER_MODEL_NONE_CLS, COMPOSER_REASONING_CLS,
} from "./composerClasses.ts";
import { cn } from "./ui/cn.ts";
import { MENU_HEADING_CLS } from "./ui/menuClasses.ts";

const SWITCH_CLS = "inline-flex items-center min-w-0 p-0 border-0 rounded-pill bg-transparent [font:inherit] text-left cursor-pointer disabled:cursor-progress focus-visible:[outline:var(--ring)] focus-visible:outline-offset-[var(--ring-offset)] [@media(pointer:coarse)]:relative [@media(pointer:coarse)]:before:content-[''] [@media(pointer:coarse)]:before:absolute [@media(pointer:coarse)]:before:top-1/2 [@media(pointer:coarse)]:before:right-0 [@media(pointer:coarse)]:before:left-0 [@media(pointer:coarse)]:before:h-[var(--touch-target)] [@media(pointer:coarse)]:before:-translate-y-1/2";

export type AgyMenuKind = "model" | "effort";

export interface AgyMenuOption {
  value: string;
  label: string;
  current: boolean;
}

interface OptimisticAgyState {
  paneId: string;
  baselineModel: string | null;
  baselineEffort: string | null;
  modelId: string | null;
  modelLabel: string | null;
  effort: string | null;
}

export interface AgyModelMenuState {
  ready: boolean;
  mode: AgyMenuKind | null;
  open: boolean;
  switching: boolean;
  disabled: boolean;
  displayModel: string | null;
  displayEffort: string | null;
  effortOptions: readonly AgyEffort[];
  options: AgyMenuOption[];
  selectedIndex: number;
  setSelectedIndex: (index: number) => void;
  toggleModel: () => void;
  toggleEffort: () => void;
  close: () => void;
  pick: (value: string) => void;
}

export function useAgyModelMenu(
  paneId: string,
  metadataModel: string | null,
  metadataEffort: string | null,
  onSwitch: ((command: string) => Promise<void>) | undefined,
  disabled: boolean,
  suppressed: boolean,
  surfaceRef: RefObject<HTMLDivElement | null>,
  onError: (message: string) => void,
): AgyModelMenuState {
  const { fetchAgentModels } = useMachineApi();
  const [models, setModels] = useState<AgyModelOption[]>([]);
  const [mode, setMode] = useState<AgyMenuKind | null>(null);
  const [switching, setSwitching] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [optimistic, setOptimistic] = useState<OptimisticAgyState | null>(null);
  const busy = useRef(false);
  const enabled = Boolean(onSwitch);
  const onSwitchRef = useRef(onSwitch);
  onSwitchRef.current = onSwitch;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    setMode(null);
    setOptimistic(null);
  }, [paneId]);

  // Drop optimistic display as soon as server metadata advances from the baseline captured at switch time.
  const activeOptimistic = optimistic !== null
    && optimistic.paneId === paneId
    && optimistic.baselineModel === metadataModel
    && optimistic.baselineEffort === metadataEffort
    ? optimistic
    : null;

  useEffect(() => {
    if (optimistic !== null && activeOptimistic === null) setOptimistic(null);
  }, [optimistic, activeOptimistic]);

  useEffect(() => {
    if (!enabled) { setModels([]); return; }
    let active = true;
    void fetchAgyModels(fetchAgentModels).then((items) => { if (active) setModels(items); }).catch(() => {});
    return () => { active = false; };
  }, [enabled, fetchAgentModels]);

  useEffect(() => {
    if (mode === null) return;
    if (!enabled || disabled || suppressed || switching) setMode(null);
  }, [mode, enabled, disabled, suppressed, switching]);

  const displayModel = activeOptimistic ? activeOptimistic.modelLabel : metadataModel;
  const displayEffort = activeOptimistic ? activeOptimistic.effort : metadataEffort;

  const matchedModel = useMemo(() => {
    if (activeOptimistic?.modelId) {
      const found = models.find((item) => item.id === activeOptimistic.modelId);
      if (found) return found;
    }
    return matchAgyModel(models, displayModel);
  }, [models, activeOptimistic, displayModel]);

  const effortOptions = useMemo<readonly AgyEffort[]>(
    () => (matchedModel ? matchedModel.efforts : AGY_EFFORTS),
    [matchedModel],
  );

  const options = useMemo<AgyMenuOption[]>(() => {
    if (mode === "model") {
      return models.map((item) => ({
        value: item.id,
        label: item.label,
        current: matchedModel?.id === item.id,
      }));
    }
    if (mode === "effort") {
      const currentLower = displayEffort?.trim().toLowerCase() ?? "";
      return effortOptions.map((level) => ({
        value: level,
        label: level,
        current: currentLower === level,
      }));
    }
    return [];
  }, [mode, models, matchedModel, effortOptions, displayEffort]);

  const pick = useCallback((value: string) => {
    const switcher = onSwitchRef.current;
    if (!switcher || disabled || busy.current || mode === null) return;
    let command: string;
    let nextOptimistic: OptimisticAgyState;
    try {
      if (mode === "model") {
        const chosen = models.find((item) => item.id === value);
        if (!chosen) return;
        const built = agyModelCommand(chosen, displayEffort);
        command = built.command;
        nextOptimistic = {
          paneId,
          baselineModel: metadataModel,
          baselineEffort: metadataEffort,
          modelId: chosen.id,
          modelLabel: chosen.label,
          effort: built.effort,
        };
      } else {
        if (!effortOptions.includes(value as AgyEffort)) return;
        command = agyEffortCommand(value);
        nextOptimistic = {
          paneId,
          baselineModel: metadataModel,
          baselineEffort: metadataEffort,
          modelId: matchedModel?.id ?? null,
          modelLabel: displayModel,
          effort: value,
        };
      }
    } catch (error: unknown) {
      onErrorRef.current(error instanceof Error ? error.message : "切换参数无效");
      return;
    }

    setMode(null);
    busy.current = true;
    setSwitching(true);
    void switcher(command)
      .then(() => { setOptimistic(nextOptimistic); })
      .catch((error: unknown) => onErrorRef.current(error instanceof Error ? error.message : "切换未确认，请检查终端"))
      .finally(() => { busy.current = false; setSwitching(false); });
  }, [disabled, mode, models, displayEffort, paneId, metadataModel, metadataEffort, effortOptions, matchedModel, displayModel]);

  const open = mode !== null && !suppressed && options.length > 0;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!surfaceRef.current?.contains(event.target as Node | null)) setMode(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setMode(null); return; }
      if (event.key === "ArrowDown") { event.preventDefault(); event.stopPropagation(); setSelectedIndex((i) => (i + 1) % options.length); return; }
      if (event.key === "ArrowUp") { event.preventDefault(); event.stopPropagation(); setSelectedIndex((i) => (i - 1 + options.length) % options.length); return; }
      if (event.key === "Enter") {
        const chosen = options[selectedIndex];
        if (chosen) { event.preventDefault(); event.stopPropagation(); pick(chosen.value); }
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, options, selectedIndex, surfaceRef, pick]);

  const toggleModel = useCallback(() => {
    if (!enabled || disabled || switching || models.length === 0) return;
    setMode((current) => {
      const next = current === "model" ? null : "model";
      if (next === "model") {
        const idx = matchedModel ? models.findIndex((item) => item.id === matchedModel.id) : -1;
        setSelectedIndex(idx >= 0 ? idx : 0);
        void fetchAgyModels(fetchAgentModels).then((items) => { if (items.length > 0) setModels(items); }).catch(() => {});
      }
      return next;
    });
  }, [enabled, disabled, switching, models, matchedModel, fetchAgentModels]);

  const toggleEffort = useCallback(() => {
    if (!enabled || disabled || switching || effortOptions.length === 0) return;
    setMode((current) => {
      const next = current === "effort" ? null : "effort";
      if (next === "effort") {
        const currentLower = displayEffort?.trim().toLowerCase() ?? "";
        const idx = effortOptions.findIndex((level) => level === currentLower);
        setSelectedIndex(idx >= 0 ? idx : 0);
      }
      return next;
    });
  }, [enabled, disabled, switching, effortOptions, displayEffort]);

  const close = useCallback(() => setMode(null), []);

  return {
    ready: enabled && models.length > 0,
    mode,
    open,
    switching,
    disabled: disabled || switching,
    displayModel,
    displayEffort,
    effortOptions,
    options,
    selectedIndex,
    setSelectedIndex,
    toggleModel,
    toggleEffort,
    close,
    pick,
  };
}

export function AgyModelMenu({ menu }: { menu: AgyModelMenuState }) {
  usePhoneSheetBack(menu.close, menu.open);
  if (!menu.open) return null;
  const heading = menu.mode === "effort" ? "Reasoning Effort" : "切换模型";
  return (
    <div className={COMPOSER_MENU_CLS}>
      <button
        type="button"
        className={COMPOSER_MENU_CLOSE_CLS}
        aria-label={`关闭${heading}`}
        title="关闭"
        onMouseDown={(event) => event.preventDefault()}
        onClick={menu.close}
      >
        <X aria-hidden="true" />
      </button>
      <div className="composer-menu-list flex-none flex flex-col" role="listbox" aria-label={heading}>
        <div className="composer-menu-group contents">
          <div className={MENU_HEADING_CLS}>{heading}</div>
          {menu.options.map((option, index) => (
            <button
              key={option.value}
              type="button"
              className={COMPOSER_MENU_ITEM_CLS}
              role="option"
              aria-selected={index === menu.selectedIndex}
              disabled={menu.disabled}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => menu.setSelectedIndex(index)}
              onClick={() => menu.pick(option.value)}
            >
              <span className={COMPOSER_MENU_MAIN_CLS}>{option.label}</span>
              {option.current && <span className={COMPOSER_MENU_HINT_CLS}>当前</span>}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The model and the level in the composer's pill, each opening its own menu while the session can take a change. */
export function AgyModelButtons({ menu }: { menu: AgyModelMenuState }) {
  const t = useT();
  const model = menu.displayModel ? pillModel(menu.displayModel, null) : null;
  const effort = menu.displayEffort;
  const pressable = !menu.disabled || menu.switching;
  const modelCls = !model ? COMPOSER_MODEL_NONE_CLS : model.named ? COMPOSER_MODEL_NAMED_CLS : COMPOSER_MODEL_ID_CLS;
  const modelTitle = menu.displayModel ?? t("Model not available");
  const level = effort && <>
    <span className="composer-reasoning-full visually-hidden">{t("Reasoning {effort}", { effort })}</span>
    <span className="composer-reasoning-dot mr-[var(--space-2)]" aria-hidden="true">·</span>
    <span className="composer-reasoning-short" aria-hidden="true">{effort}</span>
  </>;
  const levelTitle = effort ? t("Reasoning effort: {effort}", { effort }) : undefined;
  return (
    <span className="composer-model-info inline-flex flex-[0_1_auto] items-center gap-[var(--space-2)] self-stretch min-w-0" role="group" aria-label={t("Model and reasoning")}>
      {pressable
        ? <button type="button" className={cn(modelCls, SWITCH_CLS)} title={modelTitle} aria-haspopup="listbox" aria-expanded={menu.open && menu.mode === "model"} disabled={menu.disabled} onClick={menu.toggleModel}>
          {menu.switching ? "切换中…" : model?.text ?? t("Model —")}
        </button>
        : <span className={modelCls} title={modelTitle}>{model?.text ?? t("Model —")}</span>}
      {effort && (pressable && menu.effortOptions.length > 0
        ? <button type="button" className={cn(COMPOSER_REASONING_CLS, SWITCH_CLS)} title={levelTitle} aria-haspopup="listbox" aria-expanded={menu.open && menu.mode === "effort"} disabled={menu.disabled} onClick={menu.toggleEffort}>{level}</button>
        : <span className={COMPOSER_REASONING_CLS} title={levelTitle}>{level}</span>)}
    </span>
  );
}
