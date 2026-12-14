import { createRoot } from "react-dom/client";
import { ReceivedMaterialPreview } from "../../src/staff-workflow-received-preview";
import { workflowFileDigest, workflowFileContentType, type StaffWorkflowFile } from "../../src/staff-workflow-files-api";
import { SharedDutyError } from "../../src/shared-staff-duty-api";

export async function openReceived(name: string, input: number[], deny: boolean, readOnly: boolean) {
  const bytes = new Uint8Array(input);
  const file: StaffWorkflowFile = {
    caseId: crypto.randomUUID(), id: crypto.randomUUID(), kind: "material", stepKey: null, name,
    sha256: await workflowFileDigest(bytes.buffer), mime: workflowFileContentType(name, bytes), size: bytes.length,
    uploadedAt: new Date().toISOString(), uploaderName: "테스트",
  };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  function finish(message: string) { root.unmount(); host.textContent = message; }
  root.render(<form onSubmit={event => { event.preventDefault(); finish("unexpected submit"); }}>
    <ReceivedMaterialPreview file={file} disabled={false} readOnly={readOnly} load={async () => {
      if (deny) throw new SharedDutyError("access", "denied");
      return bytes;
    }} onClose={() => finish("closed")} onAccessLost={() => finish("denied")}
      onRevision={async value => {
        host.dataset.bytes = JSON.stringify(Array.from(new Uint8Array(await value.arrayBuffer())));
        finish(value.name);
      }} />
  </form>);
}
