import { View, div } from 'gpui-kit';
import { checking, closeOverlay, props, run } from 'herdr';
import { desk } from './live.js';
import Clock from './clock.js';
import Panel from './panel/controller.js';

export default class Schedules extends View {
  init(_, cx) {
    const { mode, overlay } = props() ?? {};
    if (overlay !== undefined && !checking() && desk()?.children?.some(n=>n.id==='schedules-page')) {
      closeOverlay(overlay);
      run('layout.select',{stack:'desk',child:'schedules-page'});
      return;
    }
    this.page = mode === 'page' || overlay !== undefined ? new Panel() : new Clock();
    this.page.init(cx);
  }

  render(cx) {
    return this.page?.render?.(cx) ?? div();
  }
}
