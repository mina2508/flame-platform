import useDialog from '../../lib/useDialog.js';

// The card of a pop-up dialog: role="dialog" + aria-modal, focus moved in and
// kept inside, Escape closes, focus returns to the opener. Renders a <div> or,
// with as="form", a <form>. Other props pass through.
export default function DialogCard({ as: Tag = 'div', onClose, label, children, ...rest }) {
  const dlg = useDialog(onClose, label);
  return <Tag {...dlg} {...rest}>{children}</Tag>;
}
