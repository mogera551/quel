import { createBinder } from "../binder/createBinder";
import { getTemplateByUUID } from "../component/Template";
import { setupInvokerCommands } from "../polyfill/invokerCommands/setupInvokerCommands";
import { createLoopContext } from "../loopContext/createLoopContext";
import { ILoopContext } from "../loopContext/types";
import { utils } from "../utils";
import { IBinding, IContentBindings, IComponentPartial } from "./types";

class ContentBindings implements IContentBindings {
  #uuid: string;
  #component?: IComponentPartial;
  #template?: HTMLTemplateElement;
  #childBindings?: IBinding[];
  #parentBinding?: IBinding;
  #loopContext?: ILoopContext;
  #childNodes?: Node[];
  #fragment?: DocumentFragment;
  #loopable = false;
  #useKeyed: boolean;
  #patternName: string;
  #localTreeNodes: Set<IBinding> = new Set();

  get component(): IComponentPartial | undefined {
    return this.#component;
  }
  set component(value: IComponentPartial | undefined) {
    if (typeof value !== "undefined") {
      (this.#useKeyed !== value.quelUseKeyed) && utils.raise("useKeyed is different");  
    }
    this.#component = value;
  }
  get template(): HTMLTemplateElement {
    if (typeof this.#template === "undefined") {
      this.#template = getTemplateByUUID(this.#uuid) ?? utils.raise("template is undefined");
    }
    return this.#template;
  }

  get childBindings(): IBinding[] {
    if (typeof this.#childBindings === "undefined") {
      utils.raise("childBindings is undefined");
    }
    return this.#childBindings;
  }

  get parentBinding(): IBinding | undefined {
    return this.#parentBinding;
  }
  set parentBinding(value: IBinding | undefined) {
    if (typeof value !== "undefined") {
      (this.#loopable !== value.loopable) && utils.raise("loopable is different");
    }
    this.#parentBinding = value;
  }

  get loopContext(): ILoopContext | undefined {
    return this.#loopContext;
  }

  get childNodes(): Node[] {
    if (typeof this.#childNodes === "undefined") {
      utils.raise("childNodes is undefined");
    }
    return this.#childNodes;
  }

  // 直下の if や loop が展開したノードは、テンプレートの childNodes に含まれない
  #childrenAt(node: Node | undefined): IContentBindings[] | undefined {
    if (!(node instanceof Comment)) return;
    return this.childBindings.find(binding => binding.nodeProperty.node === node && binding.expandable)?.childrenContentBindings;
  }

  get lastChildNode(): Node | undefined {
    const node = this.childNodes.at(-1);
    return this.#childrenAt(node)?.at(-1)?.lastChildNode ?? node;
  }

  get currentLoopContext(): ILoopContext | undefined {
    return this.#loopContext ?? this.parentContentBindings?.currentLoopContext;
  }

  get parentContentBindings(): IContentBindings | undefined {
    return this.parentBinding?.parentContentBindings;
  }

  get fragment(): DocumentFragment {
    if (typeof this.#fragment === "undefined") {
      utils.raise("fragment is undefined");
    }
    return this.#fragment;
  }

  get allChildBindings(): IBinding[] {
    const allChildBindings:IBinding[] = [];
    for(let i = 0; i < this.childBindings.length; i++) {
      allChildBindings.push(this.childBindings[i]);
      for(let j = 0; j < this.childBindings[i].childrenContentBindings.length; j++) {
        allChildBindings.push(...this.childBindings[i].childrenContentBindings[j].allChildBindings);
      }
    }
    return allChildBindings;
  }

  get loopable(): boolean {
    return this.#loopable;
  }

  get useKeyed(): boolean {
    return this.#useKeyed;
  }

  get patternName(): string {
    return this.#patternName;
  }

  get localTreeNodes(): Set<IBinding> {
    return this.#localTreeNodes;
  }

  constructor(
    uuid: string,
    useKeyed: boolean          = false,
    useInvokerCommands: boolean = false, 
    loopable: boolean          = false,
    patternName: string        = "", // loopable === trueの場合のみ有効
  ) {
    this.#uuid = uuid;
    this.#useKeyed = useKeyed;
    this.#loopable = loopable;
    this.#patternName = patternName;
    const binder = createBinder(this.template, this.useKeyed);
    this.#fragment = document.importNode(this.template.content, true); // See http://var.blog.jp/archives/76177033.html
    this.#childBindings = binder.createBindings(this.#fragment, this);
    if (useInvokerCommands) {
      setupInvokerCommands(this.#fragment);
    }
    this.#childNodes = Array.from(this.#fragment.childNodes);
    if (loopable) {
      this.#loopContext = createLoopContext(this);
      for(let i = 0; i < this.childBindings.length; i++) {
        const binding = this.childBindings[i];
        if (binding.stateProperty.lastWildCard !== this.patternName) continue;
        this.#localTreeNodes.add(binding);
        this.#loopContext?.loopTreeNodesByName[binding.statePropertyName]?.add(binding) ??
          (this.#loopContext.loopTreeNodesByName[binding.statePropertyName] = new Set([binding]));
      }
    }
  }

  removeChildNodes():void {
    for (const node of this.childNodes) {
      this.fragment.appendChild(node);
      for (const child of this.#childrenAt(node) ?? []) {
        child.removeChildNodes();
        this.fragment.appendChild(child.fragment);
      }
    }
  }

  /**
   * register bindings to summary
   */
  registerBindingsToSummary() {
    const quelBindingSummary = this.component?.quelBindingSummary ?? utils.raise("bindingSummary is undefined");
    for(let i = 0; i < this.childBindings.length; i++) {
      quelBindingSummary.register(this.childBindings[i]);
    }
  }

  dispose(): void {
    // childrenBindingsの構造はそのまま保持しておく
    // 構造を保持しておくことで、再利用時に再構築する必要がなくなる
    // 構造は変化しない、変化するのは、bindingのchildrenContentBindings
    this.childBindings.forEach(binding => binding.dispose());
    this.loopContext?.dispose();
    this.#parentBinding = undefined;
    this.removeChildNodes();
    const key = `${this.#uuid}\t${this.#useKeyed}\t${this.#loopable}\t${this.#patternName}`;
    _cache[key]?.push(this) ?? (_cache[key] = [this]);
  }

  rebuild(): void {
    const selectValues = [];
    for(let i = 0; i < this.childBindings.length; i++) {
      const binding = this.childBindings[i];
      if (binding.nodeProperty.isSelectValue) {
        selectValues.push(binding);
      } else {
        binding.rebuild();
      }
    }
    for(let i = 0; i < selectValues.length; i++) {
      selectValues[i].rebuild();
    }
  }
}

const _cache: {[ key: string ]: IContentBindings[]} = {};

export function createContentBindings(
  uuid: string,
  parentBinding: IBinding, 
): IContentBindings {
  const component = parentBinding.component ?? utils.raise("component is undefined");
  const useKeyed = component.quelUseKeyed;
  const useInvokerCommands = component.quelUseInvokeCommands;
  const loopable = parentBinding.loopable;
  const patterName = loopable ? parentBinding.statePropertyName + ".*" : "";
  const key = `${uuid}\t${useKeyed}\t${loopable}\t${patterName}`;
  let contentBindings = _cache[key]?.pop();
  if (typeof contentBindings === "undefined") {
    contentBindings = new ContentBindings(uuid, useKeyed, useInvokerCommands, loopable, patterName);
  }
  contentBindings.component = component;
  contentBindings.parentBinding = parentBinding;
  contentBindings.registerBindingsToSummary();
  return contentBindings;
}

export function createRootContentBindings(
  component: IComponentPartial,
  uuid: string,
): IContentBindings {
  const useKeyed = component.quelUseKeyed;
  const useInvokerCommands = component.quelUseInvokeCommands;
  const loopable = false;
  const key = `${uuid}\t${useKeyed}\t${loopable}\t`;
  let contentBindings = _cache[key]?.pop();
  if (typeof contentBindings === "undefined") {
    contentBindings = new ContentBindings(uuid, useKeyed, useInvokerCommands, loopable);
  }
  contentBindings.component = component;
  contentBindings.registerBindingsToSummary();
  return contentBindings;
}
