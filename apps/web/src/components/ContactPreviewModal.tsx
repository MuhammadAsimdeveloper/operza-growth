import { Link } from 'react-router-dom';
import type { Contact } from '../lib/types';
import { Icon } from './Icon';
import { Avatar, Badge, StatusBadge } from './ui';
import { Modal } from './Modal';

export function ContactPreviewModal({ contact, onClose }: { contact: Contact | null; onClose: () => void }) {
  if (!contact) return null;

  const name = `${contact.firstName} ${contact.lastName}`.trim() || 'Unnamed contact';

  return (
    <Modal title="Contact preview" onClose={onClose} className="modal--side contact-preview-modal">
      <div className="contact-preview__identity">
        <Avatar name={name} size="lg" />
        <div className="contact-preview__identity-copy">
          <h2>{name}</h2>
          <p>{contact.company || 'No company listed'}</p>
          <StatusBadge status={contact.status} />
        </div>
      </div>

      <dl className="contact-preview__details">
        <div>
          <dt>Email</dt>
          <dd>{contact.email || 'Not provided'}</dd>
        </div>
        <div>
          <dt>Phone</dt>
          <dd>{contact.phone || 'Not provided'}</dd>
        </div>
        <div>
          <dt>Owner</dt>
          <dd>{contact.owner || 'Unassigned'}</dd>
        </div>
        <div>
          <dt>Source</dt>
          <dd>{contact.source || 'Unknown'}</dd>
        </div>
      </dl>

      <section className="contact-preview__tags" aria-labelledby="contact-preview-tags">
        <h3 id="contact-preview-tags">Tags</h3>
        {contact.tags?.length ? (
          <div className="contact-preview__tag-list">
            {contact.tags.map((tag) => <Badge key={tag}>{tag}</Badge>)}
          </div>
        ) : <p>No tags</p>}
      </section>

      <div className="contact-preview__hint">
        <span>This preview keeps your current pipeline or calendar view open.</span>
      </div>

      <div className="contact-preview__footer">
        <Link className="btn btn--primary" to={`/contacts/${contact.id}`} onClick={onClose}>
          Open full contact <Icon name="arrow-up-right" size={14} />
        </Link>
      </div>
    </Modal>
  );
}
