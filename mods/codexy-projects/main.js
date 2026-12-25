import { View } from 'gpui-kit';
import { props } from 'herdr';
import Conversation from './dialogs/conversation.js';
import Preview from './dialogs/preview.js';
import Picker from './dialogs/picker.js';
import Menu from './dialogs/menu.js';
import { HomeTab } from './desk/pages.js';
import Navigation from './desk/navigation.js';
import Home from './desk/home.js';
import SectionTabs from './desk/tabs.js';
import Inbox from './desk/inbox.js';
import Navigator from './sidebar/navigator.js';
import Sidebar, { ProjectHome } from './sidebar/view.js';

const screens = {
  brand: Navigation,
  'home-tab': HomeTab,
  'project-home': ProjectHome,
  home: Home,
  'pr-inbox': Inbox,
  'section-tabs': SectionTabs,
  'tab-list': SectionTabs,
  navigator: Navigator,
  import: Picker,
  'add-project': Picker,
  preview: Preview,
  conversation: Conversation,
};

export default class Projects extends View {
  init(_, cx) {
    const p = props() ?? {};
    const Screen = p.mode ? screens[p.mode] ?? Menu : Sidebar;
    this.page = new Screen();
    this.page.init?.(p, cx);
  }

  render(cx) {
    return this.page.render(cx);
  }

  close(cx) {
    return this.page?.close?.(cx);
  }
}
