export interface DomRow {
  id: number;
  label: string;
  depth: number;
  hasChildren: boolean;
}

export interface DomHit {
  id: number;
  ancestors: number[];
  label: string;
  tag: string;
  selector: string;
  role?: string;
  text?: string;
  rect: { x: number; y: number; w: number; h: number };
  viewport: { width: number; height: number };
}

export const domInspector = String.raw`
  const domIds = new WeakMap(), domElements = new Map();
  let domSeq = 0, domUpdate = 0, watchingDom = false;
  function identify(el) {
    if (!domIds.has(el)) domIds.set(el, ++domSeq);
    const id = domIds.get(el);
    domElements.set(id, new WeakRef(el));
    return id;
  }
  function visible(el) {
    if (!el || !el.isConnected || el.matches("script,style,link,template,noscript,meta,head,[hidden]")) return false;
    const style = getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0";
  }
  function domLabel(el) {
    const name = el.id ? "#" + el.id : el.classList[0] ? "." + el.classList[0] : "";
    return (el.localName + name).slice(0,90);
  }
  function selectorFor(el) {
    const parts = [];
    while (el && el !== document.documentElement) {
      const tag = CSS.escape(el.localName);
      const id = el.id && "#" + CSS.escape(el.id);
      if (id && document.querySelectorAll(id).length === 1) {
        parts.unshift(id);
        break;
      }
      const parent = el.parentElement;
      let part = tag;
      const cls = el.classList[0];
      if (cls && parent && parent.querySelectorAll(":scope > " + tag + "." + CSS.escape(cls)).length === 1) {
        part += "." + CSS.escape(cls);
      } else if (parent && parent.querySelectorAll(":scope > " + tag).length > 1) {
        let index = 1;
        for (let prev=el.previousElementSibling; prev; prev=prev.previousElementSibling)
          if (prev.localName === el.localName) index++;
        part += ":nth-of-type(" + index + ")";
      }
      parts.unshift(part);
      el = parent;
    }
    return parts.join(" > ");
  }
  function listDom(open) {
    const rows = [];
    const expanded = new Set(open);
    const stack = [[document.body,0]];
    while (stack.length) {
      const [el, depth] = stack.pop();
      if (!visible(el)) continue;
      const id = identify(el);
      const children = Array.from(el.children).filter(visible);
      rows.push({ id, label: domLabel(el), depth, hasChildren: children.length > 0 });
      if (depth === 0 || expanded.has(id)) {
        for(let i=children.length-1;i>=0;i--) stack.push([children[i],depth+1]);
      }
    }
    return rows;
  }
  function chooseDom(x,y) {
    let el = document.elementFromPoint(x * innerWidth, y * innerHeight);
    if (!el || el === document.body || el === document.documentElement) return null;
    const interactive = el.closest("button,a[href],label,input,select,textarea,summary,[role=button],[role=link]");
    if (interactive && visible(interactive)) return interactive;
    const base = el.getBoundingClientRect();
    let best = el, score = -1;
    while (el && el !== document.body) {
      const r = el.getBoundingClientRect();
      if (Math.abs(r.left-base.left)>2 || Math.abs(r.top-base.top)>2 ||
          Math.abs(r.width-base.width)>3 || Math.abs(r.height-base.height)>3) break;
      let rank = el.matches("img,svg,video,canvas,h1,h2,h3,p,li") ? 7 : 0;
      if (el.id) rank += 5;
      if (el.hasAttribute("role") || el.hasAttribute("aria-label")) rank += 4;
      if (el.classList.length) rank += 2;
      if (Array.from(el.childNodes).some(node => node.nodeType === 3 && node.textContent.trim())) rank += 3;
      if (rank > score && visible(el)) { best = el; score = rank; }
      el = el.parentElement;
    }
    return best;
  }
  function describeDom(d) {
    const el = d.id ? domElements.get(d.id)?.deref() : chooseDom(d.x,d.y);
    if (!visible(el) || el === document.body) return null;
    if (d.reveal) el.scrollIntoView({block:"nearest",inline:"nearest",behavior:"instant"});
    const r = el.getBoundingClientRect();
    const x = Math.max(0,r.left), y = Math.max(0,r.top);
    const w = Math.min(innerWidth,r.right)-x, h = Math.min(innerHeight,r.bottom)-y;
    if (w<=0 || h<=0) return null;
    const ancestors = [];
    for (let p=el.parentElement;p && p!==document.documentElement;p=p.parentElement) ancestors.push(identify(p));
    const pct = n => Math.round(n*10000)/100;
    const hit = { id:identify(el), label:domLabel(el), ancestors, tag:el.localName,
      rect:{x:pct(x/innerWidth),y:pct(y/innerHeight),w:pct(w/innerWidth),h:pct(h/innerHeight)},
      viewport:{width:innerWidth,height:innerHeight} };
    if (d.preview) return hit;
    hit.selector = selectorFor(el);
    hit.role = (el.getAttribute("role") || "").slice(0,60);
    if (!el.closest("input,textarea,select,[contenteditable]") && !el.querySelector("input,textarea,select,[contenteditable]")) {
      hit.text = (el.innerText || el.getAttribute("alt") || "").trim().replace(/\s+/g," ").slice(0,100);
    }
    return hit;
  }
  function queueDomChange() {
    if (!watchingDom || domUpdate) return;
    domUpdate = setTimeout(() => {
      domUpdate=0;
      for (const [id, ref] of domElements) if (!ref.deref()?.isConnected) domElements.delete(id);
      postToParent("dom-changed",{});
    },120);
  }
  const domObserver = new MutationObserver(queueDomChange);
  function watchDom(active) {
    watchingDom = active;
    domObserver.disconnect();
    if (active) domObserver.observe(document, {childList:true,subtree:true,attributes:true,attributeFilter:["class","id","hidden","style"]});
  }
  window.addEventListener("scroll",queueDomChange,true);
  window.addEventListener("resize",queueDomChange);
`;
