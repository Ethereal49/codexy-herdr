import { View, div } from 'gpui-kit';
import { props } from 'herdr';
import Clock from './clock.js';
import Panel from './panel/controller.js';

export default class Schedules extends View {
  init(_, cx) {
    this.page = props()?.overlay === undefined ? new Clock() : new Panel();
    this.page.init(cx);
  }

  render() {
    return this.page.render?.() ?? div();
  }
}
