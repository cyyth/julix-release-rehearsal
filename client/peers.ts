import { EditorSelection, type ChangeDesc } from "@codemirror/state";
import { type EditorView, RectangleMarker, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import type { PresenceChannel } from "@paperboatlab/collab/session";
import { mapPresence, textPresence, type TextPresence, type TextPresenceEvent } from "@paperboatlab/collab/presence";
import type { FormattedSession as ScriptSession } from "./scriptHistory.ts";
import { personColor, textPointers, type TextPointer } from "@paperboatlab/ui";

export type Person = Pick<TextPresenceEvent, "name" | "color" | "by">;
type Peer = Person & { value: TextPresence; seen: number };
const through = (value: TextPresence, changes: ChangeDesc) =>
  mapPresence(value, (pos, bias) => changes.mapPos(pos, bias));

// Send anchors in accepted coordinates. Also project onto the submitted prefix
// so the relay can verify it against an exact receipt when an ACK is in flight.
function outgoing(session: ScriptSession, value: TextPresence) {
  const base = session.presenceBase;
  if (!base) return;
  const sent = session.presenceSubmission,
    changes = session.pendingChanges;
  const project = (count: number) => changes.slice(count).reduceRight((p, c) => through(p, c.invertedDesc), value);
  return { ...base, ...project(0), ...(sent && { submitted: { ...sent, value: project(sent.count) } }) };
}
function incoming(session: ScriptSession, event: TextPresenceEvent) {
  const base = session.presenceBase;
  if (
    !base ||
    base.path !== event.path ||
    base.session !== event.session ||
    base.epoch !== event.epoch ||
    base.version !== event.version
  )
    return;
  const value = textPresence(event.value, session.confirmedLength);
  return value && session.pendingChanges.reduce(through, value);
}

export function peerLayer(session: ScriptSession, channel: PresenceChannel, people: (p: Person[]) => void) {
  return ViewPlugin.define((view) => {
    const peers = new Map<string, Peer>();
    const layer = document.createElement("div");
    layer.className = "peer-layer";
    layer.setAttribute("aria-hidden", "true");
    view.dom.append(layer);
    const renderPointers = textPointers(layer, view.contentDOM, {
      viewport: view.scrollDOM,
      gutter: () => view.scrollDOM.querySelector(".cm-gutters-before")?.getBoundingClientRect().right ?? 0,
    });
    let pointer: TextPresence["pointer"] = null;
    let timer: number | undefined,
      disposed = false,
      sent = false;
    function publish() {
      timer = undefined;
      if (disposed) return;
      const { anchor, head } = view.state.selection.main;
      const selection = view.hasFocus ? { anchor, head } : null;
      if (!sent && !pointer && !selection) return;
      const data = outgoing(session, { pointer, selection });
      if (data && channel.publish(data)) sent = !!(pointer || selection);
    }
    function schedule() {
      if (timer === undefined) timer = window.setTimeout(publish, 45);
    }
    function move(e: PointerEvent) {
      const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
      pointer = pos === null ? null : { pos };
      schedule();
    }
    function leave() {
      pointer = null;
      schedule();
    }
    view.contentDOM.addEventListener("pointermove", move);
    view.contentDOM.addEventListener("pointerleave", leave);
    function draw() {
      if (disposed) return;
      view.requestMeasure({
        key: layer,
        read: measure,
        write: ({ elements, pointers, left, top, width, height }) => {
          if (disposed) return;
          Object.assign(layer.style, {
            left: `${left}px`,
            top: `${top}px`,
            width: `${width}px`,
            height: `${height}px`,
          });
          layer.replaceChildren(...elements);
          renderPointers(pointers);
        },
      });
    }
    // CodeMirror supplies rectangles in this window's document coordinates,
    // including wrapped and bidirectional ranges. The overlay never enters the text.
    function measure(v: EditorView) {
      const rect = v.scrollDOM.getBoundingClientRect(),
        editor = v.dom.getBoundingClientRect();
      const elements: HTMLElement[] = [];
      const pointers: TextPointer[] = [];
      function mark(peer: Peer, kind: string, range: ReturnType<typeof EditorSelection.range>) {
        for (const box of RectangleMarker.forRange(v, `peer-${kind}`, range)) {
          const el = box.draw();
          el.dataset.name = peer.name;
          el.style.color = personColor(peer.color);
          el.style.left = `${box.left - v.scrollDOM.scrollLeft}px`;
          el.style.top = `${box.top - v.scrollDOM.scrollTop}px`;
          elements.push(el);
        }
      }
      for (const peer of peers.values()) {
        const { selection, pointer } = peer.value;
        if (selection) {
          const { anchor, head } = selection;
          if (anchor !== head) mark(peer, "selection", EditorSelection.range(anchor, head));
          mark(peer, "caret", EditorSelection.cursor(head));
        }
        if (pointer) {
          const edge = v.coordsAtPos(pointer.pos);
          if (edge)
            pointers.push({ id: peer.by, name: peer.name, color: personColor(peer.color), pos: pointer.pos, edge });
        }
      }
      return {
        elements,
        pointers,
        left: rect.left - editor.left,
        top: rect.top - editor.top,
        width: v.scrollDOM.clientWidth,
        height: v.scrollDOM.clientHeight,
      };
    }
    function changed() {
      people([...peers.values()]);
      draw();
    }
    const off = channel.listenPresence((frame) => {
      if (!frame) {
        peers.clear();
        changed();
        schedule();
        return;
      }
      const event = frame as TextPresenceEvent;
      if (event.path !== session.path) return;
      if (event.value === null) {
        if (peers.delete(event.by)) changed();
        return;
      }
      const value = incoming(session, event);
      if (!value) return;
      const old = peers.get(event.by);
      peers.set(event.by, { name: event.name, color: event.color, by: event.by, value, seen: Date.now() });
      if (!old || old.name !== event.name || old.color !== event.color) changed();
      else draw();
    });
    const heartbeat = window.setInterval(() => {
      let expired = false;
      for (const [id, p] of peers)
        if (Date.now() - p.seen >= 6000) {
          peers.delete(id);
          expired = true;
        }
      if (expired) changed();
      schedule();
    }, 1500);
    view.scrollDOM.addEventListener("scroll", draw);
    const unsubscribe = session.subscribe(schedule);
    return {
      update(u: ViewUpdate) {
        if (u.docChanged) {
          for (const p of peers.values()) p.value = through(p.value, u.changes);
          if (pointer) pointer = { pos: u.changes.mapPos(pointer.pos, 1) };
        }
        if (u.docChanged || u.geometryChanged || u.viewportChanged) draw();
        if (u.docChanged || u.selectionSet || u.focusChanged) schedule();
      },
      destroy() {
        disposed = true;
        off();
        unsubscribe();
        clearTimeout(timer);
        clearInterval(heartbeat);
        view.contentDOM.removeEventListener("pointermove", move);
        view.contentDOM.removeEventListener("pointerleave", leave);
        view.scrollDOM.removeEventListener("scroll", draw);
        renderPointers([]);
        layer.remove();
        const base = session.presenceBase;
        if (base && sent) channel.publish({ ...base, pointer: null, selection: null });
      },
    };
  });
}
