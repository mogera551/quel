import "jest";
import { generateComponentClass } from "../../src/component/generateComponentClass";
import { IComponent } from "../../src/component/types";

async function makeComponent(name: string, html: string, useKeyed: boolean) {
  class State {
    visible = false;
    rows = [
      { name: "A", enabled: true, values: [1, 2] },
      { name: "B", enabled: false, values: [3] },
    ];
  }
  customElements.define(name, generateComponentClass({
    html, State: State as unknown as typeof Object, moduleConfig: { useKeyed },
  }));
  const component = document.createElement(name) as IComponent;
  const updater = component.quelUpdater;
  // Drive the real updater explicitly so a failed rebuild rejects the test.
  jest.spyOn(updater, "start").mockImplementation(() => {});
  await component.connectedCallback();
  return {
    values: () => Array.from(component.querySelectorAll("span, strong"), el => el.textContent),
    async update(changes: Partial<State>) {
      updater.addProcess(() => Object.assign(component.quelState, changes), undefined, []);
      await updater.exec();
    },
    async reverse() {
      const state = component.quelState as unknown as State;
      updater.addProcess(() => { state.rows = state.rows.slice().reverse(); }, undefined, []);
      await updater.exec();
    },
    async append() {
      const state = component.quelState as unknown as State;
      updater.addProcess(() => {
        state.rows = state.rows.concat({ name: "C", enabled: true, values: [4] });
      }, undefined, []);
      await updater.exec();
    },
  };
}

describe("rebuilding a conditional inside a loop", () => {
  it.each([true, false])("retains the row for a shared flag (useKeyed=%s)", async useKeyed => {
    const component = await makeComponent("shared-flag-" + useKeyed,
      "{{loop:rows}}{{if:visible}}<span>{{rows.*.name}}</span>{{end:}}{{end:}}<strong>end</strong>", useKeyed);
    expect(component.values()).toEqual(["end"]);
    await component.update({ visible: true });
    expect(component.values()).toEqual(["A", "B", "end"]);
    await component.update({ visible: false });
    expect(component.values()).toEqual(["end"]);
    await component.reverse();
    await component.update({ visible: true });
    expect(component.values()).toEqual(["B", "A", "end"]);
    await component.append();
    expect(component.values()).toEqual(["B", "A", "C", "end"]);
    await component.reverse();
    expect(component.values()).toEqual(["C", "A", "B", "end"]);
  });

  it("restores both enclosing loop indexes", async () => {
    const component = await makeComponent("nested-loops",
      "{{loop:rows}}{{loop:rows.*.values}}{{if:visible}}" +
      "<span>{{rows.*.name}}/{{rows.*.values.*}}</span>{{end:}}{{end:}}{{end:}}", true);
    await component.update({ visible: true });
    expect(component.values()).toEqual(["A/1", "A/2", "B/3"]);
    await component.update({ visible: false });
    await component.reverse();
    await component.update({ visible: true });
    expect(component.values()).toEqual(["B/3", "A/1", "A/2"]);
    await component.reverse();
    expect(component.values()).toEqual(["A/1", "A/2", "B/3"]);
  });

  it("retains the enclosing row through another condition", async () => {
    const component = await makeComponent("nested-branches",
      "{{loop:rows}}{{if:rows.*.enabled}}{{if:visible}}" +
      "<span>{{rows.*.name}}</span>{{end:}}{{end:}}{{end:}}", true);
    await component.update({ visible: true });
    expect(component.values()).toEqual(["A"]);
    await component.update({ visible: false });
    expect(component.values()).toEqual([]);
  });

  it("can still rebuild a condition outside any loop", async () => {
    const component = await makeComponent("plain-branch",
      "{{if:visible}}<span>shown</span>{{end:}}", true);
    await component.update({ visible: true });
    expect(component.values()).toEqual(["shown"]);
  });
});
