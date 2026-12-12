import {
  Camera,
  Download,
  FileText,
  Film,
  Image as ImageIcon,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import {
  formatDate,
  getAllPastAndCurrentYears,
  readFileAsDataUrl,
  todayYmd,
  useAutoCurrentYear,
} from '../../lib/utils';
import {
  sanitizeNameInput,
  validateDate,
  validateName,
  validateRequiredText,
  validateYear,
} from '../../lib/validation';
import type { GalleryItem, MandalDocument, MandalSnapshot, MediaType } from '../../types/mandal';
import {
  Button,
  Card,
  CardContent,
  ConfirmDialog,
  EmptyState,
  Input,
  Label,
  Modal,
  SafeImage,
  SegmentedTabs,
  Select,
  Textarea,
} from '../ui/primitives';

interface GalleryViewProps {
  snapshot: MandalSnapshot;
  onRefresh: () => Promise<void>;
  onRequireAuth: () => void;
}

export function GalleryView({ snapshot, onRefresh, onRequireAuth }: GalleryViewProps) {
  const { t, lang } = useI18n();
  const { gallery, documents, permissions, festivalYears = [] } = snapshot;
  const currentYear = useAutoCurrentYear();

  const [tab, setTab] = useState<'gallery' | 'documents'>('gallery');
  const [yearFilter, setYearFilter] = useState('All');
  const [search, setSearch] = useState('');

  const [mediaModal, setMediaModal] = useState(false);
  const [mediaForm, setMediaForm] = useState({
    title: '',
    mediaType: 'photo' as MediaType,
    url: '',
    year: String(currentYear),
    eventName: '',
    description: '',
  });
  const [lightbox, setLightbox] = useState<GalleryItem | null>(null);
  const [deletingMedia, setDeletingMedia] = useState<GalleryItem | null>(null);

  const [docModal, setDocModal] = useState(false);
  const [docForm, setDocForm] = useState({
    title: '',
    category: 'Other' as MandalDocument['category'],
    year: String(currentYear),
    documentNo: '',
    issuedBy: '',
    issueDate: todayYmd(),
    expiryDate: '',
    fileUrl: '',
    fileName: '',
    notes: '',
  });
  const [deletingDoc, setDeletingDoc] = useState<MandalDocument | null>(null);
  const [mediaErrors, setMediaErrors] = useState<Record<string, string>>({});
  const [docErrors, setDocErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  const years = useMemo(
    () =>
      getAllPastAndCurrentYears(
        [
          ...festivalYears.map((y) => y.year),
          ...gallery.map((g) => g.year),
          ...documents.map((d) => d.year),
        ],
        currentYear,
      ),
    [festivalYears, gallery, documents, currentYear],
  );

  const filteredGallery = useMemo(() => {
    const q = search.trim().toLowerCase();
    return gallery.filter((g) => {
      if (yearFilter !== 'All' && String(g.year) !== yearFilter) return false;
      if (!q) return true;
      return (
        g.title.toLowerCase().includes(q) ||
        g.eventName.toLowerCase().includes(q) ||
        g.description.toLowerCase().includes(q)
      );
    });
  }, [gallery, yearFilter, search]);

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return documents.filter((d) => {
      if (yearFilter !== 'All' && String(d.year) !== yearFilter) return false;
      if (!q) return true;
      return (
        d.title.toLowerCase().includes(q) ||
        d.documentNo.toLowerCase().includes(q) ||
        d.issuedBy.toLowerCase().includes(q)
      );
    });
  }, [documents, yearFilter, search]);

  const handleMediaFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await readFileAsDataUrl(file, 2.5 * 1024 * 1024);
      setMediaForm((prev) => ({ ...prev, url: dataUrl, mediaType: 'photo' }));
      toast.success(`Loaded ${file.name}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load photo');
    }
  };

  const handleDocFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await readFileAsDataUrl(file, 2.5 * 1024 * 1024);
      setDocForm((prev) => ({ ...prev, fileUrl: dataUrl, fileName: file.name }));
      toast.success(`Attached ${file.name}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to attach file');
    }
  };

  const submitMedia = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    const titleErr = validateRequiredText(mediaForm.title, 'Title', 2);
    if (titleErr) errs.title = titleErr;
    const yearErr = validateYear(mediaForm.year);
    if (yearErr) errs.year = yearErr;
    const eventErr = validateRequiredText(mediaForm.eventName, 'Event / Ceremony Name', 2);
    if (eventErr) errs.eventName = eventErr;
    if (!mediaForm.url.trim()) {
      errs.url = 'Upload a photo or provide a valid https:// URL.';
    }
    setMediaErrors(errs);
    if (Object.keys(errs).length > 0) {
      toast.error(Object.values(errs)[0]);
      return;
    }

    setSubmitting(true);
    try {
      await api.createGalleryItem({
        ...mediaForm,
        year: Number(mediaForm.year),
      });
      toast.success(`Added "${mediaForm.title}" to festival archive`);
      setMediaModal(false);
      setMediaErrors({});
      setMediaForm({
        title: '',
        mediaType: 'photo',
        url: '',
        year: String(new Date().getFullYear()),
        eventName: '',
        description: '',
      });
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to upload media');
    } finally {
      setSubmitting(false);
    }
  };

  const deleteMedia = async () => {
    if (!deletingMedia) return;
    setSubmitting(true);
    try {
      await api.deleteGalleryItem(deletingMedia.id);
      toast.success(`Deleted "${deletingMedia.title}"`);
      setDeletingMedia(null);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete media');
    } finally {
      setSubmitting(false);
    }
  };

  const submitDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    const titleErr = validateRequiredText(docForm.title, 'Document Title', 2);
    if (titleErr) errs.title = titleErr;
    const yearErr = validateYear(docForm.year);
    if (yearErr) errs.year = yearErr;
    const noErr = validateRequiredText(docForm.documentNo, 'Reference / Permit Number', 2);
    if (noErr) errs.documentNo = noErr;
    const issuerErr = validateName(docForm.issuedBy, 'Issuing Authority', { allowAmpersand: true });
    if (issuerErr) errs.issuedBy = issuerErr;
    const issueErr = validateDate(docForm.issueDate);
    if (issueErr) errs.issueDate = issueErr;
    setDocErrors(errs);
    if (Object.keys(errs).length > 0) {
      toast.error(Object.values(errs)[0]);
      return;
    }

    setSubmitting(true);
    try {
      await api.createDocument({
        ...docForm,
        year: Number(docForm.year),
        expiryDate: docForm.expiryDate || undefined,
        fileUrl: docForm.fileUrl || undefined,
        fileName: docForm.fileName || undefined,
      });
      toast.success(`Archived document "${docForm.title}"`);
      setDocModal(false);
      setDocErrors({});
      setDocForm({
        title: '',
        category: 'Permission / NOC',
        year: String(new Date().getFullYear()),
        documentNo: '',
        issuedBy: '',
        issueDate: todayYmd(),
        expiryDate: '',
        fileUrl: '',
        fileName: '',
        notes: '',
      });
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to archive document');
    } finally {
      setSubmitting(false);
    }
  };

  const deleteDoc = async () => {
    if (!deletingDoc) return;
    setSubmitting(true);
    try {
      await api.deleteDocument(deletingDoc.id);
      toast.success(`Deleted "${deletingDoc.title}"`);
      setDeletingDoc(null);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete document');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-stone-900 dark:text-stone-50">
            {t('galleryTitle')}
          </h1>
          <p className="text-xs sm:text-sm text-stone-500 dark:text-stone-400 mt-0.5">
            {t('gallerySub')}
          </p>
        </div>
        {(permissions.canManageDocuments || permissions.canManageGallery) && (
          <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto">
            {permissions.canManageDocuments && (
              <Button
                variant="outline"
                onClick={() => {
                  setDocErrors({});
                  setDocModal(true);
                }}
                className="w-full sm:w-auto"
              >
                <FileText className="w-4 h-4 shrink-0" />
                <span className="truncate">{t('addDocumentBtn')}</span>
              </Button>
            )}
            {permissions.canManageGallery && (
              <Button
                onClick={() => {
                  setMediaErrors({});
                  setMediaModal(true);
                }}
                className="w-full sm:w-auto"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span className="truncate">{t('uploadMediaBtn')}</span>
              </Button>
            )}
          </div>
        )}
      </div>

      {/* Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <SegmentedTabs
          value={tab}
          onChange={setTab}
          options={[
            { value: 'gallery', label: t('photoGalleryTab'), count: gallery.length },
            { value: 'documents', label: t('permissionsRecordsTab'), count: documents.length },
          ]}
        />
        <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2.5 w-full lg:w-auto lg:flex-1 lg:justify-end">
          <div className="relative w-full sm:min-w-[190px] sm:max-w-xs sm:flex-1">
            <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('searchArchivePlaceholder')}
              className="pl-9"
            />
          </div>
          <div className="flex items-center gap-2.5">
            <Select
              aria-label="Filter by Year"
              value={yearFilter}
              onChange={(e) => setYearFilter(e.target.value)}
              className="w-full sm:w-36 font-mono"
            >
              <option value="All">{t('allYears')}</option>
              {years.map((y) => (
                <option key={y} value={String(y)}>
                  {y}
                </option>
              ))}
            </Select>
          </div>
        </div>
      </div>

      {tab === 'gallery' ? (
        filteredGallery.length === 0 ? (
          <Card>
            <EmptyState
              icon={<ImageIcon className="w-5 h-5" />}
              title="No festival media found"
              description="Upload photos or video links organized by year and program to build the Mandal archive."
            />
          </Card>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredGallery.map((item) => (
              <Card key={item.id} className="overflow-hidden flex flex-col">
                <button
                  type="button"
                  onClick={() => setLightbox(item)}
                  className="relative aspect-[4/3] w-full overflow-hidden bg-stone-100 dark:bg-stone-900 group cursor-pointer text-left"
                >
                  {item.mediaType === 'video' ? (
                    <div className="w-full h-full flex flex-col items-center justify-center bg-stone-900 text-amber-300 p-4">
                      <Film className="w-10 h-10 mb-2" />
                      <span className="text-xs font-medium">Festival Video Clip</span>
                    </div>
                  ) : (
                    <SafeImage
                      src={item.url}
                      alt={item.title}
                      className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                      fallbackTitle={item.title}
                    />
                  )}
                </button>
                <CardContent className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div>
                    <div className="text-xs text-saffron-700 dark:text-amber-400 font-medium">
                      <span className="font-mono tabular-nums">{item.year}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{item.eventName}</span>
                    </div>
                    <h3 className="text-sm font-semibold text-stone-900 dark:text-stone-50 mt-1">
                      {item.title}
                    </h3>
                    {item.description && (
                      <p className="text-xs text-stone-500 dark:text-stone-400 mt-1 line-clamp-2">
                        {item.description}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-stone-200/70 dark:border-stone-800 text-[11px] text-stone-500">
                    <span>By {item.uploadedBy}</span>
                    {permissions.canManageGallery && (
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => setDeletingMedia(item)}
                        className="h-8 w-8 text-red-600 hover:text-red-700 dark:text-red-400"
                        aria-label={`Delete ${item.title}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )
      ) : (
        <Card>
          {filteredDocs.length === 0 ? (
            <EmptyState
              icon={<FileText className="w-5 h-5" />}
              title="No documents match"
              description="Store municipal NOCs, police permissions, insurance policies, and trust registrations."
            />
          ) : (
            <>
              {/* Mobile Document Cards */}
              <div className="md:hidden divide-y divide-stone-200/70 dark:divide-stone-800/80">
                {filteredDocs.map((doc) => (
                  <div key={doc.id} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                          {doc.title}
                        </p>
                        <p className="font-mono tabular-nums text-xs text-saffron-700 dark:text-amber-400">
                          {doc.documentNo}
                        </p>
                      </div>
                      <span className="font-mono text-xs text-stone-500 shrink-0">{doc.year}</span>
                    </div>
                    <div className="text-xs text-stone-600 dark:text-stone-300 space-y-0.5">
                      <p className="font-medium">{doc.issuedBy}</p>
                      <p className="font-mono text-[11px] text-stone-500">
                        Issued: {formatDate(doc.issueDate)}
                        {doc.expiryDate ? ` · Exp: ${formatDate(doc.expiryDate)}` : ''}
                      </p>
                      {doc.notes && <p className="text-stone-500 pt-0.5">{doc.notes}</p>}
                    </div>
                    <div className="flex items-center justify-end gap-2 pt-1">
                      {doc.fileUrl && (
                        <a
                          href={doc.fileUrl}
                          download={doc.fileName || `${doc.documentNo}.pdf`}
                          className="inline-flex items-center gap-1.5 px-3 h-9 rounded-lg border border-stone-200 dark:border-stone-700 text-xs font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-stone-800"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download
                        </a>
                      )}
                      {permissions.canManageDocuments && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setDeletingDoc(doc)}
                          className="text-red-600 hover:text-red-700 dark:text-red-400"
                          aria-label={`Delete ${doc.title}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop Documents Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-stone-200/80 dark:border-stone-800 text-xs font-medium text-stone-500 dark:text-stone-400">
                      <th className="py-3 px-5">{t('colDocRef')}</th>
                      <th className="py-3 px-4">Year</th>
                      <th className="py-3 px-4">{t('colAuthority')}</th>
                      <th className="py-3 px-4">{t('colIssuedValid')}</th>
                      <th className="py-3 px-5 text-right">{t('actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200/70 dark:divide-stone-800/80 text-sm">
                    {filteredDocs.map((doc) => (
                      <tr key={doc.id} className="hover:bg-stone-50/80 dark:hover:bg-stone-900/40">
                        <td className="py-3 px-5">
                          <div className="font-medium text-stone-900 dark:text-stone-100">
                            {doc.title}
                          </div>
                          <div className="font-mono tabular-nums text-xs text-saffron-700 dark:text-amber-400">
                            {doc.documentNo}
                          </div>
                          {doc.notes && (
                            <p className="text-xs text-stone-500 mt-0.5 max-w-md">{doc.notes}</p>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs">
                          <div className="font-mono tabular-nums font-medium text-stone-700 dark:text-stone-200">
                            {doc.year}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs text-stone-700 dark:text-stone-300">
                          {doc.issuedBy}
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-xs text-stone-600 dark:text-stone-400 whitespace-nowrap">
                          <div>{formatDate(doc.issueDate)}</div>
                          {doc.expiryDate && (
                            <div className="text-stone-500">Exp: {formatDate(doc.expiryDate)}</div>
                          )}
                        </td>
                        <td className="py-3 px-5">
                          <div className="flex items-center justify-end gap-1">
                            {doc.fileUrl && (
                              <a
                                href={doc.fileUrl}
                                download={doc.fileName || `${doc.documentNo}.pdf`}
                                className="inline-flex items-center justify-center h-9 w-9 rounded-lg hover:bg-stone-100 dark:hover:bg-stone-800 text-stone-700 dark:text-stone-300"
                                title="Download Attachment"
                              >
                                <Download className="w-4 h-4" />
                              </a>
                            )}
                            {permissions.canManageDocuments && (
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => setDeletingDoc(doc)}
                                className="text-red-600 hover:text-red-700 dark:text-red-400"
                                aria-label={`Delete ${doc.title}`}
                              >
                                <Trash2 className="w-4 h-4" />
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>
      )}

      {/* Lightbox Modal */}
      <Modal
        open={Boolean(lightbox)}
        onClose={() => setLightbox(null)}
        title={lightbox?.title || 'Media Preview'}
        subtitle={
          lightbox
            ? `${lightbox.year} · ${lightbox.eventName} · Uploaded by ${lightbox.uploadedBy}`
            : undefined
        }
        maxWidth="xl"
      >
        {lightbox && (
          <div className="space-y-4">
            {lightbox.mediaType === 'video' ? (
              <div className="p-6 rounded-lg bg-stone-100 dark:bg-stone-900 text-center space-y-2">
                <Film className="w-10 h-10 mx-auto text-saffron-600" />
                <p className="text-sm font-medium">External Video Link</p>
                <a
                  href={lightbox.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-saffron-600 hover:underline break-all"
                >
                  {lightbox.url}
                </a>
              </div>
            ) : (
              <SafeImage
                src={lightbox.url}
                alt={lightbox.title}
                className="w-full max-h-[65vh] object-contain rounded-lg bg-stone-950/5"
              />
            )}
            {lightbox.description && (
              <p className="text-sm text-stone-600 dark:text-stone-300">{lightbox.description}</p>
            )}
          </div>
        )}
      </Modal>

      {/* Upload Media Modal */}
      <Modal
        open={mediaModal}
        onClose={() => setMediaModal(false)}
        title="Upload Festival Photo or Video"
        subtitle="Organize your digital archive by year and program."
      >
        <form onSubmit={submitMedia} noValidate className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <Label htmlFor="gal-title">Title *</Label>
              <Input
                id="gal-title"
                required
                value={mediaForm.title}
                onChange={(e) => {
                  setMediaForm({ ...mediaForm, title: e.target.value });
                  if (mediaErrors.title) setMediaErrors((p) => ({ ...p, title: '' }));
                }}
                placeholder="e.g. Anant Chaturdashi Palkhi Aarti"
              />
              {mediaErrors.title && (
                <p className="text-xs text-red-600 dark:text-red-400 mt-1">{mediaErrors.title}</p>
              )}
            </div>
            <div>
              <Label htmlFor="gal-year">Festival Year (numbers only) *</Label>
              <Select
                id="gal-year"
                value={mediaForm.year}
                onChange={(e) => {
                  setMediaForm({ ...mediaForm, year: e.target.value });
                  if (mediaErrors.year) setMediaErrors((p) => ({ ...p, year: '' }));
                }}
                className="font-mono"
              >
                {years.map((yr) => (
                  <option key={yr} value={String(yr)}>
                    {yr}
                  </option>
                ))}
              </Select>
              {mediaErrors.year && (
                <p className="text-xs text-red-600 dark:text-red-400 mt-1">{mediaErrors.year}</p>
              )}
            </div>
            <div>
              <Label htmlFor="gal-type">Media Type *</Label>
              <Select
                id="gal-type"
                value={mediaForm.mediaType}
                onChange={(e) =>
                  setMediaForm({ ...mediaForm, mediaType: e.target.value as MediaType })
                }
              >
                <option value="photo">Photograph</option>
                <option value="video">Video URL</option>
              </Select>
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor="gal-event">Event / Ceremony Name *</Label>
              <Input
                id="gal-event"
                required
                value={mediaForm.eventName}
                onChange={(e) => {
                  setMediaForm({ ...mediaForm, eventName: e.target.value });
                  if (mediaErrors.eventName) setMediaErrors((p) => ({ ...p, eventName: '' }));
                }}
                placeholder="e.g. Evening Maha Aarti, Cultural Night"
              />
              {mediaErrors.eventName && (
                <p className="text-xs text-red-600 dark:text-red-400 mt-1">
                  {mediaErrors.eventName}
                </p>
              )}
            </div>
          </div>

          {mediaForm.mediaType === 'photo' ? (
            <div className="space-y-2">
              <Label htmlFor="gal-file">Upload Photo or Capture via Camera (max 2.5 MB)</Label>
              <div className="flex flex-wrap items-center gap-2.5">
                <label
                  htmlFor="gal-file"
                  className="inline-flex items-center gap-2 px-3.5 h-10 rounded-lg border border-stone-300 dark:border-stone-700 text-xs font-medium cursor-pointer hover:bg-stone-50 dark:hover:bg-stone-800"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Choose Image
                </label>
                <label
                  htmlFor="gal-camera"
                  className="inline-flex items-center gap-2 px-3.5 h-10 rounded-lg border border-saffron-300 dark:border-amber-700/60 bg-saffron-50/70 dark:bg-saffron-600/15 text-saffron-700 dark:text-amber-300 text-xs font-medium cursor-pointer hover:bg-saffron-100/70 dark:hover:bg-saffron-600/25"
                >
                  <Camera className="w-3.5 h-3.5" />
                  Camera
                </label>
                <input
                  id="gal-file"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleMediaFile}
                  className="sr-only"
                />
                <input
                  id="gal-camera"
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handleMediaFile}
                  className="sr-only"
                />
                <span className="text-xs text-stone-500">or paste an https:// URL below</span>
              </div>
              <Input
                value={mediaForm.url.startsWith('data:') ? '(Uploaded image ready)' : mediaForm.url}
                onChange={(e) => {
                  setMediaForm({ ...mediaForm, url: e.target.value });
                  if (mediaErrors.url) setMediaErrors((p) => ({ ...p, url: '' }));
                }}
                placeholder="https://..."
                disabled={mediaForm.url.startsWith('data:')}
              />
              {mediaErrors.url && (
                <p className="text-xs text-red-600 dark:text-red-400 mt-1">{mediaErrors.url}</p>
              )}
            </div>
          ) : (
            <div>
              <Label htmlFor="gal-url">Video URL (https://) *</Label>
              <Input
                id="gal-url"
                type="url"
                required
                value={mediaForm.url}
                onChange={(e) => {
                  setMediaForm({ ...mediaForm, url: e.target.value });
                  if (mediaErrors.url) setMediaErrors((p) => ({ ...p, url: '' }));
                }}
                placeholder="https://..."
              />
              {mediaErrors.url && (
                <p className="text-xs text-red-600 dark:text-red-400 mt-1">{mediaErrors.url}</p>
              )}
            </div>
          )}

          <div>
            <Label htmlFor="gal-desc">Caption / Description</Label>
            <Textarea
              id="gal-desc"
              rows={2}
              value={mediaForm.description}
              onChange={(e) => setMediaForm({ ...mediaForm, description: e.target.value })}
            />
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 pt-2">
            <Button variant="outline" onClick={() => setMediaModal(false)} className="w-full sm:w-auto">
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={submitting} className="w-full sm:w-auto">
              {submitting ? t('saving') : lang === 'mr' ? 'संग्रहात जतन करा' : 'Save to Archive'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Add Document Modal */}
      <Modal
        open={docModal}
        onClose={() => setDocModal(false)}
        title="Archive Official Document"
        subtitle="Store NOC permits, registrations, insurance, and bills."
      >
        <form onSubmit={submitDoc} noValidate className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <Label htmlFor="doc-title">Document Title *</Label>
              <Input
                id="doc-title"
                required
                value={docForm.title}
                onChange={(e) => {
                  setDocForm({ ...docForm, title: e.target.value });
                  if (docErrors.title) setDocErrors((p) => ({ ...p, title: '' }));
                }}
              />
              {docErrors.title && (
                <p className="text-xs text-red-600 dark:text-red-400 mt-1">{docErrors.title}</p>
              )}
            </div>
            <div>
              <Label htmlFor="doc-year">Year · वर्ष *</Label>
              <Select
                id="doc-year"
                value={docForm.year}
                onChange={(e) => {
                  setDocForm({ ...docForm, year: e.target.value });
                  if (docErrors.year) setDocErrors((p) => ({ ...p, year: '' }));
                }}
                className="font-mono"
              >
                {years.map((yr) => (
                  <option key={yr} value={String(yr)}>
                    {yr}
                  </option>
                ))}
              </Select>
              {docErrors.year && (
                <p className="text-xs text-red-600 dark:text-red-400 mt-1">{docErrors.year}</p>
              )}
            </div>
            <div>
              <Label htmlFor="doc-no">Reference / Permit Number *</Label>
              <Input
                id="doc-no"
                required
                value={docForm.documentNo}
                onChange={(e) => {
                  setDocForm({ ...docForm, documentNo: e.target.value });
                  if (docErrors.documentNo) setDocErrors((p) => ({ ...p, documentNo: '' }));
                }}
              />
              {docErrors.documentNo && (
                <p className="text-xs text-red-600 dark:text-red-400 mt-1">{docErrors.documentNo}</p>
              )}
            </div>
            <div>
              <Label htmlFor="doc-issuer">Issuing Authority (letters only) *</Label>
              <Input
                id="doc-issuer"
                required
                value={docForm.issuedBy}
                onChange={(e) => {
                  setDocForm({ ...docForm, issuedBy: sanitizeNameInput(e.target.value, true) });
                  if (docErrors.issuedBy) setDocErrors((p) => ({ ...p, issuedBy: '' }));
                }}
                placeholder="e.g. Municipal Corporation"
              />
              {docErrors.issuedBy && (
                <p className="text-xs text-red-600 dark:text-red-400 mt-1">{docErrors.issuedBy}</p>
              )}
            </div>
            <div>
              <Label htmlFor="doc-issue">Issue Date *</Label>
              <Input
                id="doc-issue"
                type="date"
                required
                value={docForm.issueDate}
                onChange={(e) => {
                  setDocForm({ ...docForm, issueDate: e.target.value });
                  if (docErrors.issueDate) setDocErrors((p) => ({ ...p, issueDate: '' }));
                }}
              />
              {docErrors.issueDate && (
                <p className="text-xs text-red-600 dark:text-red-400 mt-1">{docErrors.issueDate}</p>
              )}
            </div>
            <div>
              <Label htmlFor="doc-exp">Expiry Date (Optional)</Label>
              <Input
                id="doc-exp"
                type="date"
                value={docForm.expiryDate}
                onChange={(e) => setDocForm({ ...docForm, expiryDate: e.target.value })}
              />
            </div>
          </div>

          <div>
            <Label htmlFor="doc-file">Attach Scanned PDF or Photo (Optional, max 2.5 MB)</Label>
            <div className="flex flex-wrap items-center gap-2.5">
              <label
                htmlFor="doc-file"
                className="inline-flex items-center gap-2 px-3.5 h-10 rounded-lg border border-stone-300 dark:border-stone-700 text-xs font-medium cursor-pointer hover:bg-stone-50 dark:hover:bg-stone-800"
              >
                <Upload className="w-3.5 h-3.5" />
                Attach File
              </label>
              <label
                htmlFor="doc-camera"
                className="inline-flex items-center gap-2 px-3.5 h-10 rounded-lg border border-saffron-300 dark:border-amber-700/60 bg-saffron-50/70 dark:bg-saffron-600/15 text-saffron-700 dark:text-amber-300 text-xs font-medium cursor-pointer hover:bg-saffron-100/70 dark:hover:bg-saffron-600/25"
              >
                <Camera className="w-3.5 h-3.5" />
                Scan Camera
              </label>
              {docForm.fileName && (
                <span className="text-xs text-stone-600 dark:text-stone-300 truncate max-w-[180px]">
                  {docForm.fileName}
                </span>
              )}
            </div>
            <input
              id="doc-file"
              type="file"
              accept="application/pdf,image/png,image/jpeg,image/webp"
              onChange={handleDocFile}
              className="sr-only"
            />
            <input
              id="doc-camera"
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleDocFile}
              className="sr-only"
            />
          </div>

          <div>
            <Label htmlFor="doc-notes">Notes</Label>
            <Textarea
              id="doc-notes"
              rows={2}
              value={docForm.notes}
              onChange={(e) => setDocForm({ ...docForm, notes: e.target.value })}
            />
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 pt-2">
            <Button variant="outline" onClick={() => setDocModal(false)} className="w-full sm:w-auto">
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={submitting} className="w-full sm:w-auto">
              {submitting ? t('saving') : t('save')}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deletingMedia)}
        onClose={() => setDeletingMedia(null)}
        onConfirm={deleteMedia}
        loading={submitting}
        title="Remove Gallery Item"
        description={`Delete "${deletingMedia?.title}" from the festival archive?`}
      />
      <ConfirmDialog
        open={Boolean(deletingDoc)}
        onClose={() => setDeletingDoc(null)}
        onConfirm={deleteDoc}
        loading={submitting}
        title="Delete Official Document"
        description={`Permanently delete "${deletingDoc?.title}" (${deletingDoc?.documentNo})?`}
      />
    </div>
  );
}
