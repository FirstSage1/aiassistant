import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { oduvanchikSkin } from "@ykurilov/agent-chat-skin-oduvanchik";

/**
 * Панель мастера с перетаскиваемой левой границей.
 * Ширина хранится в этом компоненте, а не в App: при перетаскивании
 * перерисовывается только панель, а не вся админская страница.
 * Ширина панели сообщается странице через CSS-переменную: рабочая область
 * слева сужается, чтобы панель ничего не перекрывала.
 */

const STORAGE_KEY = "aiassistant.master-panel-width";
const DEFAULT_WIDTH = 420;
const MIN_WIDTH = 320;
const MAX_WIDTH = 1200;
const MIN_WORKSPACE = 720;
const NARROW_SCREEN = 640;
const HANDLE_WIDTH = 12;

const BaseAgentPanel = oduvanchikSkin.AgentPanel;
type BasePanelProps = ComponentProps<typeof BaseAgentPanel>;

function viewportWidth(): number {
  return typeof window === "undefined" ? 1440 : window.innerWidth;
}

function widthBounds(): { min: number; max: number } {
  const max = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, viewportWidth() - MIN_WORKSPACE));
  return { min: MIN_WIDTH, max };
}

function clampWidth(value: number): number {
  const { min, max } = widthBounds();
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function readStoredWidth(defaultWidth: number): number {
  if (typeof window === "undefined") return clampWidth(defaultWidth);
  try {
    const stored = Number(window.localStorage.getItem(STORAGE_KEY));
    if (Number.isFinite(stored) && stored > 0) return clampWidth(stored);
  } catch {
    // localStorage может быть недоступен (приватный режим, настройки браузера).
  }
  return clampWidth(defaultWidth);
}

function ResizableAgentPanel(props: BasePanelProps) {
  const [width, setWidth] = useState(() => readStoredWidth(props.width || DEFAULT_WIDTH));
  const [viewport, setViewport] = useState(() => viewportWidth());
  const narrow = viewport <= NARROW_SCREEN;
  const [dragging, setDragging] = useState(false);
  const draggingRef = useRef(false);
  const frameRef = useRef<number | null>(null);
  const lastXRef = useRef(0);

  const commitWidth = useCallback((clientX: number) => {
    setWidth(clampWidth(viewportWidth() - clientX));
  }, []);

  const scheduleWidth = useCallback(
    (clientX: number) => {
      lastXRef.current = clientX;
      if (frameRef.current !== null) return;
      frameRef.current = window.requestAnimationFrame(() => {
        frameRef.current = null;
        commitWidth(lastXRef.current);
      });
    },
    [commitWidth],
  );

  const finishDrag = useCallback(() => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setDragging(false);
    if (frameRef.current !== null) {
      window.cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
      commitWidth(lastXRef.current);
    }
    document.body.classList.remove("master-panel-resizing");
  }, [commitWidth]);

  // Если окно сузили, панель не должна вылезти за экран. Заодно следим,
  // не пора ли перейти в полноэкранный режим на узком экране.
  useEffect(() => {
    const handleResize = () => {
      setViewport(viewportWidth());
      setWidth((current) => clampWidth(current));
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  // Страница слева получает отступ ровно в ширину открытой панели.
  // Переменная на корне не перерисовывает React-дерево при перетаскивании.
  const workspaceInset = props.open && !narrow ? width : 0;
  const workspaceWidth = Math.max(0, viewport - workspaceInset);
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--master-panel-inset", `${workspaceInset}px`);
    root.classList.toggle("master-workspace-le-900", workspaceWidth <= 900);
    root.classList.toggle("master-workspace-le-720", workspaceWidth <= 720);
    return () => {
      root.style.removeProperty("--master-panel-inset");
      root.classList.remove("master-workspace-le-900", "master-workspace-le-720");
    };
  }, [viewport, workspaceInset, workspaceWidth]);

  // Сохраняем ширину с небольшой задержкой, чтобы не писать в localStorage на каждый кадр.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(STORAGE_KEY, String(width));
      } catch {
        // игнорируем недоступное хранилище
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [width]);

  // Панель закрыли во время перетаскивания — завершаем жест.
  useEffect(() => {
    if (props.open) return;
    finishDrag();
  }, [props.open, finishDrag]);

  useEffect(() => {
    return () => {
      if (frameRef.current !== null) window.cancelAnimationFrame(frameRef.current);
      document.body.classList.remove("master-panel-resizing");
    };
  }, []);

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !props.open) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    draggingRef.current = true;
    lastXRef.current = event.clientX;
    setDragging(true);
    document.body.classList.add("master-panel-resizing");
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!draggingRef.current) return;
    scheduleWidth(event.clientX);
  }

  function onPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    finishDrag();
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const bounds = widthBounds();
    const step = event.shiftKey ? 64 : 16;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setWidth((current) => clampWidth(current + step));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setWidth((current) => clampWidth(current - step));
    } else if (event.key === "Home") {
      event.preventDefault();
      setWidth(bounds.min);
    } else if (event.key === "End") {
      event.preventDefault();
      setWidth(bounds.max);
    }
  }

  const resizable = props.mode === "overlay";
  const bounds = widthBounds();

  return (
    <>
      <BaseAgentPanel {...props} width={width} />
      {resizable && (
        <div
          className="master-panel-resizer"
          hidden={!props.open}
          data-dragging={dragging ? "true" : undefined}
          role="separator"
          aria-orientation="vertical"
          aria-label="Изменить ширину панели мастера"
          aria-valuemin={bounds.min}
          aria-valuemax={bounds.max}
          aria-valuenow={width}
          aria-valuetext={`${width} px`}
          tabIndex={0}
          title="Потяните, чтобы изменить ширину"
          style={{ right: width - HANDLE_WIDTH / 2 }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={finishDrag}
          onLostPointerCapture={finishDrag}
          onDoubleClick={() => setWidth(clampWidth(DEFAULT_WIDTH))}
          onKeyDown={onKeyDown}
        />
      )}
    </>
  );
}

export const resizableMasterSkin: typeof oduvanchikSkin = {
  ...oduvanchikSkin,
  AgentPanel: ResizableAgentPanel,
};
