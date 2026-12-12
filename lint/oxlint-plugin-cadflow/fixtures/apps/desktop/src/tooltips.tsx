import { Button } from '@cadflow/ui/components/button';
import { Tooltip } from '@cadflow/ui/components/tooltip';

const Frame = (props: { title: string }) => <section>{props.title}</section>;

export const own = <Button title="Remove">x</Button>;
export const native = <span title="acme.go">Go</span>;
export const fine = (
  <Tooltip label="Remove">
    <Button aria-label="Remove">x</Button>
  </Tooltip>
);
export const prop = <Frame title="Keys" />;
