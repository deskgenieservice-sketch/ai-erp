// 通讯录:与消息页同一个左右两栏页面,左栏默认停在「通讯录」;点某个人在右栏打开对话
import ImPage from '../im/ImPage';

export default function DirectoryPage() {
  return <ImPage defaultTab="contacts" />;
}
