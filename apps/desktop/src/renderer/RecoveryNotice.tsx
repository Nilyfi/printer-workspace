import { useEffect, useState } from "react";
import { CircleCheck, X } from "lucide-react";
import { Button } from "./components";

export function RecoveryNotice({ hidden = false }: { hidden?: boolean }) {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const timeout = setTimeout(() => setVisible(false), 5000);
    return () => clearTimeout(timeout);
  }, []);
  return (
    <div className="recovery-toast-layer" hidden={hidden}>
      <div className="recovery-toast" inert={!visible} aria-hidden={!visible}>
        <CircleCheck size={17} aria-hidden="true" />
        <span role="status">Восстановлен предыдущий документ</span>
        <Button
          icon={X}
          className="icon-button"
          aria-label="Закрыть уведомление о восстановлении"
          onClick={() => setVisible(false)}
        />
      </div>
    </div>
  );
}
