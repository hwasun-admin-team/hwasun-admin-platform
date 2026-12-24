import { bindPrivacyContents, privacyNoticeView } from "./privacy-notice";

const main = document.querySelector<HTMLElement>("#main")!;
main.innerHTML = privacyNoticeView();
bindPrivacyContents(main, location.hash.slice(1));
