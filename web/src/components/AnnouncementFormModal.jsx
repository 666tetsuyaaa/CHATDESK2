import { useState } from "react";
import FieldError, { invalidInput } from "./FieldError.jsx";
import { LIMITS, hasErrors, maxLength, requiredText, serverErrors } from "../utils/validation.js";

const FIELD_CLASS =
  "w-full rounded-lg border border-gray-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-gold/40";

export default function AnnouncementFormModal({ initialAnnouncement, offices = [], officeName = null, onSave, onClose }) {
  const [title, setTitle] = useState(initialAnnouncement?.title ?? "");
  const [content, setContent] = useState(initialAnnouncement?.content ?? "");
  // Super Admin picks the office (or General); an Office Admin's always
  // belongs to their own office.
  const [office, setOffice] = useState(initialAnnouncement?.office == null ? "" : String(initialAnnouncement.office));
  const [isSaving, setIsSaving] = useState(false);
  const [errors, setErrors] = useState({});
  const [errorMessage, setErrorMessage] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMessage("");
    const found = {
      title: requiredText(title, "Title") ?? maxLength(title, LIMITS.announcementTitle, "Title"),
      content: requiredText(content, "Content") ?? maxLength(content, LIMITS.announcementContent, "Content"),
    };
    setErrors(found);
    if (hasErrors(found)) return;

    setIsSaving(true);
    try {
      const payload = { title: title.trim(), content: content.trim() };
      if (!officeName) payload.office = office || null;
      await onSave(payload);
      onClose();
    } catch (error) {
      const { fields, general } = serverErrors(error, "Could not save this announcement.");
      setErrors(fields);
      setErrorMessage(general ?? "");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4">
      <form
        onSubmit={handleSubmit}
        noValidate
        className="w-full max-w-md rounded-2xl bg-white p-6 shadow-lg"
      >
        <h3 className="mb-4 text-lg font-bold text-navy">
          {initialAnnouncement ? "Edit Announcement" : "Broadcast Announcement"}
        </h3>

        <div className="mb-3">
          <label htmlFor="announcement-office" className="mb-1 block text-sm text-gray-600">Posted by</label>
          {officeName ? (
            <p id="announcement-office" className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-navy">{officeName}</p>
          ) : (
            <select
              id="announcement-office"
              value={office}
              onChange={(e) => setOffice(e.target.value)}
              className={FIELD_CLASS}
            >
              <option value="">General (all students)</option>
              {offices.map((o) => (
                <option key={o.office_id} value={String(o.office_id)}>{o.name}</option>
              ))}
            </select>
          )}
        </div>

        <div className="mb-3">
          <label htmlFor="announcement-title" className="mb-1 block text-sm text-gray-600">Title</label>
          <input
            id="announcement-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            aria-invalid={Boolean(errors.title)}
            className={`${FIELD_CLASS} ${invalidInput(errors.title)}`}
          />
          <FieldError message={errors.title} />
        </div>

        <div className="mb-4">
          <label htmlFor="announcement-content" className="mb-1 block text-sm text-gray-600">Content</label>
          <textarea
            id="announcement-content"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={5}
            aria-invalid={Boolean(errors.content)}
            className={`${FIELD_CLASS} ${invalidInput(errors.content)}`}
          />
          <div className="flex justify-between">
            <FieldError message={errors.content} />
            <span className="ml-auto mt-1 text-xs text-gray-500">
              {content.trim().length}/{LIMITS.announcementContent}
            </span>
          </div>
        </div>

        {errorMessage && <p role="alert" className="mb-3 text-sm text-red-600">{errorMessage}</p>}

        <div className="flex justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full px-4 py-1.5 text-sm text-gray-500 transition-colors hover:text-navy"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="rounded-full bg-navy px-4 py-1.5 text-sm font-medium text-white transition-colors hover:bg-navy-dark disabled:opacity-50"
          >
            {isSaving ? "Broadcasting..." : "Broadcast"}
          </button>
        </div>
      </form>
    </div>
  );
}
