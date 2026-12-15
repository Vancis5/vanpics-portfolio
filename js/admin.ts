import { installDialogLightDismissFallback } from './admin/ui.js';
import { initConnectionToasts } from './admin/toast.js';
import { initAuth } from './admin/auth.js';
import { initUploader } from './admin/uploader.js';
import { initEditor, openEditModal } from './admin/editor.js';
import { initCatalog, loadArchives, getArchivesList } from './admin/catalog.js';
import { initUtilities } from './admin/utilities.js';

installDialogLightDismissFallback();
initConnectionToasts();
initAuth();

initEditor({
  getArchivesList,
  onArchiveUpdated: loadArchives
});

initUploader({
  onUploadSuccess: loadArchives,
  onViewUploaded: (type, id) => openEditModal(type, id, getArchivesList())
});

initCatalog({
  onOpenEdit: (type, id) => openEditModal(type, id, getArchivesList())
});

initUtilities({
  onDbSorted: loadArchives
});
