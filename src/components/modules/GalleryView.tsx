import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Film,
  Image as ImageIcon,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import {
  compressImageToDataUrl,
  formatDate,
  getAllPastAndCurrentYears,
  todayYmd,
  useAutoCurrentYear,
  useDebouncedValue,
} from '../../lib/utils';
import {
  sanitizeNameInput,
  validateDate,
  validateName,
  validateRequiredText,
  validateYear,
} from '../../lib/validation';
import { triggerConfetti } from '../../lib/motion';
import type { GalleryItem, MandalDocument, MandalSnapshot, MediaType } from '../../types/mandal';
import { Reveal } from '../ui/Reveal';
import {
  Button,
  Card,
  CardContent,
  ConfirmDialog,
  EmptyState,
  Input,
  Label,
  Modal,
  PaginationBar,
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

const DOCUMENT_CATEGORIES: MandalDocument['category'][] = [
  'Permission / NOC',
  'Registration',
  'Insurance',
  'Financial Bill',
  'Meeting Minutes',
  'Other',
];

function isSafeHref(url: string | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/src/assets/')) return true;
  if (/^data:(image\/(png|jpeg|jpg|webp|gif)|application\/pdf);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function isImageAttachment(url: string | undefined, fileName?: string): boolean {
  if (!url) return false;
  if (/^data:image\//i.test(url)) return true;
  const checkTarget = (fileName || url).toLowerCase();
  return /\.(png|jpe?g|webp|gif)(\?.*)?$/.test(checkTarget);
}

function isDocumentExpired(expiryDate?: string): boolean {
  if (!expiryDate) return false;
  return expiryDate < todayYmd();
}

export function GalleryView({ snapshot, onRefresh }: GalleryViewProps) {
  const { t, lang } = useI18n();
  const { gallery, documents, permissions, festivalYears = [] } = snapshot;
  const currentYear = useAutoCurrentYear();

  const [tab, setTab] = useState<'gallery' | 'documents'>('gallery');
  const [yearFilter, setYearFilter] = useState('All');
  const [mediaTypeFilter, setMediaTypeFilter] = useState<'All' | MediaType>('All');
  const [docCategoryFilter, setDocCategoryFilter] = useState<'All' | MandalDocument['category']>('All');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 200);
  const [galleryPage, setGalleryPage] = useState(1);
  const [docPage, setDocPage] = useState(1);
  const inFlightRef = useRef(false);
  const GALLERY_PAGE_SIZE = 12;
  const DOC_PAGE_SIZE = 15;

  useEffect(() => {
    setGalleryPage(1);
    setDocPage(1);
  }, [tab, yearFilter, mediaTypeFilter, docCategoryFilter, debouncedSearch]);

  // Gallery CRUD state
  const [mediaModal, setMediaModal] = useState(false);
  const [editingMedia, setEditingMedia] = useState<GalleryItem | null>(null);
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

  // Permissions & Documents CRUD state
  const [docModal, setDocModal] = useState(false);
  const [editingDoc, setEditingDoc] = useState<MandalDocument | null>(null);
  const [viewingDoc, setViewingDoc] = useState<MandalDocument | null>(null);
  const [docForm, setDocForm] = useState({
    title: '',
    category: 'Permission / NOC' as MandalDocument['category'],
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
    const q = debouncedSearch.trim().toLowerCase();
    return gallery.filter((g) => {
      if (yearFilter !== 'All' && String(g.year) !== yearFilter) return false;
      if (mediaTypeFilter !== 'All' && g.mediaType !== mediaTypeFilter) return false;
      if (!q) return true;
      return (
        g.title.toLowerCase().includes(q) ||
        g.eventName.toLowerCase().includes(q) ||
        g.description.toLowerCase().includes(q) ||
        g.uploadedBy.toLowerCase().includes(q)
      );
    });
  }, [gallery, yearFilter, mediaTypeFilter, debouncedSearch]);

  const galleryTotalPages = Math.max(1, Math.ceil(filteredGallery.length / GALLERY_PAGE_SIZE));
  const safeGalleryPage = Math.min(galleryPage, galleryTotalPages);
  const pagedGallery = useMemo(
    () =>
      filteredGallery.slice(
        (safeGalleryPage - 1) * GALLERY_PAGE_SIZE,
        safeGalleryPage * GALLERY_PAGE_SIZE,
      ),
    [filteredGallery, safeGalleryPage],
  );

  // Lightbox Previous / Next navigation state (client-side over loaded filteredGallery)
  const lightboxIndex = useMemo(
    () => (lightbox ? filteredGallery.findIndex((g) => g.id === lightbox.id) : -1),
    [lightbox, filteredGallery],
  );
  const canNavigateLightbox = filteredGallery.length > 1 && lightboxIndex !== -1;

  const showPrevMedia = () => {
    if (!canNavigateLightbox) return;
    const prevIdx = (lightboxIndex - 1 + filteredGallery.length) % filteredGallery.length;
    setLightbox(filteredGallery[prevIdx]);
  };

  const showNextMedia = () => {
    if (!canNavigateLightbox) return;
    const nextIdx = (lightboxIndex + 1) % filteredGallery.length;
    setLightbox(filteredGallery[nextIdx]);
  };

  useEffect(() => {
    if (!lightbox || filteredGallery.length < 2) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const idx = filteredGallery.findIndex((g) => g.id === lightbox.id);
        if (idx !== -1) {
          setLightbox(filteredGallery[(idx - 1 + filteredGallery.length) % filteredGallery.length]);
        }
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        const idx = filteredGallery.findIndex((g) => g.id === lightbox.id);
        if (idx !== -1) {
          setLightbox(filteredGallery[(idx + 1) % filteredGallery.length]);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox, filteredGallery]);

  const filteredDocs = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return documents.filter((d) => {
      if (yearFilter !== 'All' && String(d.year) !== yearFilter) return false;
      if (docCategoryFilter !== 'All' && d.category !== docCategoryFilter) return false;
      if (!q) return true;
      return (
        d.title.toLowerCase().includes(q) ||
        d.documentNo.toLowerCase().includes(q) ||
        d.issuedBy.toLowerCase().includes(q) ||
        d.category.toLowerCase().includes(q) ||
        (d.notes || '').toLowerCase().includes(q)
      );
    });
  }, [documents, yearFilter, docCategoryFilter, debouncedSearch]);

  const docTotalPages = Math.max(1, Math.ceil(filteredDocs.length / DOC_PAGE_SIZE));
  const safeDocPage = Math.min(docPage, docTotalPages);
  const pagedDocs = useMemo(
    () => filteredDocs.slice((safeDocPage - 1) * DOC_PAGE_SIZE, safeDocPage * DOC_PAGE_SIZE),
    [filteredDocs, safeDocPage],
  );

  // --- Gallery Modal Openers ---
  const openCreateMedia = () => {
    setEditingMedia(null);
    setMediaErrors({});
    setMediaForm({
      title: '',
      mediaType: 'photo',
      url: '',
      year: yearFilter !== 'All' ? yearFilter : String(currentYear),
      eventName: '',
      description: '',
    });
    setMediaModal(true);
  };

  const openEditMedia = (item: GalleryItem) => {
    setLightbox(null);
    setEditingMedia(item);
    setMediaErrors({});
    setMediaForm({
      title: item.title,
      mediaType: item.mediaType,
      url: item.url,
      year: String(item.year),
      eventName: item.eventName,
      description: item.description || '',
    });
    setMediaModal(true);
  };

  // --- Document / Permission Modal Openers ---
  const openCreateDoc = () => {
    setEditingDoc(null);
    setDocErrors({});
    setDocForm({
      title: '',
      category: docCategoryFilter !== 'All' ? docCategoryFilter : 'Permission / NOC',
      year: yearFilter !== 'All' ? yearFilter : String(currentYear),
      documentNo: '',
      issuedBy: '',
      issueDate: todayYmd(),
      expiryDate: '',
      fileUrl: '',
      fileName: '',
      notes: '',
    });
    setDocModal(true);
  };

  const openEditDoc = (doc: MandalDocument) => {
    setViewingDoc(null);
    setEditingDoc(doc);
    setDocErrors({});
    setDocForm({
      title: doc.title,
      category: doc.category || 'Permission / NOC',
      year: String(doc.year),
      documentNo: doc.documentNo,
      issuedBy: doc.issuedBy,
      issueDate: doc.issueDate,
      expiryDate: doc.expiryDate || '',
      fileUrl: doc.fileUrl || '',
      fileName: doc.fileName || '',
      notes: doc.notes || '',
    });
    setDocModal(true);
  };

  const handleMediaFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageToDataUrl(file, {
        maxDimension: 1400,
        quality: 0.82,
        maxOutputBytes: 1.6 * 1024 * 1024,
      });
      setMediaForm((prev) => ({ ...prev, url: dataUrl, mediaType: 'photo' }));
      if (mediaErrors.url) setMediaErrors((p) => ({ ...p, url: '' }));
      toast.success(`Optimized & loaded ${file.name}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load photo');
    } finally {
      e.target.value = '';
    }
  };

  const handleDocFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageToDataUrl(file, {
        maxDimension: 1600,
        quality: 0.84,
        maxOutputBytes: 2.2 * 1024 * 1024,
      });
      setDocForm((prev) => ({ ...prev, fileUrl: dataUrl, fileName: file.name }));
      toast.success(`Attached ${file.name}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to attach file');
    } finally {
      e.target.value = '';
    }
  };

  const submitMedia = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current) return;
    const errs: Record<string, string> = {};
    const titleErr = validateRequiredText(mediaForm.title, 'Title', 2);
    if (titleErr) errs.title = titleErr;
    const yearErr = validateYear(mediaForm.year);
    if (yearErr) errs.year = yearErr;
    const eventErr = validateRequiredText(mediaForm.eventName, 'Event / Ceremony Name', 2);
    if (eventErr) errs.eventName = eventErr;
    if (!mediaForm.url.trim()) {
      errs.url = 'Upload a photo or provide a valid https:// URL.';
    } else if (!isSafeHref(mediaForm.url)) {
      errs.url = 'Provide a valid https:// URL or upload a PNG/JPEG/WebP image.';
    }
    setMediaErrors(errs);
    if (Object.keys(errs).length > 0) {
      toast.error(Object.values(errs)[0]);
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);
    try {
      const payload = {
        ...mediaForm,
        year: Number(mediaForm.year),
      };
      if (editingMedia) {
        await api.updateGalleryItem(editingMedia.id, payload);
        toast.success(`Updated "${mediaForm.title}"`);
      } else {
        await api.createGalleryItem(payload);
        triggerConfetti({ count: 55 });
        toast.success(`Added "${mediaForm.title}" to festival archive`);
      }
      setMediaModal(false);
      setEditingMedia(null);
      setMediaErrors({});
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save gallery item');
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const deleteMedia = async () => {
    if (!deletingMedia || inFlightRef.current) return;
    inFlightRef.current = true;
    setSubmitting(true);
    try {
      const deletedId = deletingMedia.id;
      await api.deleteGalleryItem(deletedId);
      toast.success(`Deleted "${deletingMedia.title}"`);
      if (lightbox?.id === deletedId) setLightbox(null);
      if (editingMedia?.id === deletedId) {
        setEditingMedia(null);
        setMediaModal(false);
      }
      setDeletingMedia(null);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete media');
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const submitDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current) return;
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
    if (docForm.expiryDate) {
      const expErr = validateDate(docForm.expiryDate);
      if (expErr) {
        errs.expiryDate = expErr;
      } else if (docForm.expiryDate < docForm.issueDate) {
        errs.expiryDate = 'Expiry date cannot be earlier than issue date.';
      }
    }
    setDocErrors(errs);
    if (Object.keys(errs).length > 0) {
      toast.error(Object.values(errs)[0]);
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);
    try {
      const payload = {
        ...docForm,
        year: Number(docForm.year),
        expiryDate: docForm.expiryDate || '',
        fileUrl: docForm.fileUrl || '',
        fileName: docForm.fileName || '',
        notes: docForm.notes || '',
      };
      if (editingDoc) {
        await api.updateDocument(editingDoc.id, payload);
        toast.success(`Updated "${docForm.title}"`);
      } else {
        await api.createDocument(payload);
        toast.success(`Archived document "${docForm.title}"`);
      }
      setDocModal(false);
      setEditingDoc(null);
      setDocErrors({});
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save document');
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const deleteDoc = async () => {
    if (!deletingDoc || inFlightRef.current) return;
    inFlightRef.current = true;
    setSubmitting(true);
    try {
      const deletedId = deletingDoc.id;
      await api.deleteDocument(deletedId);
      toast.success(`Deleted "${deletingDoc.title}"`);
      if (viewingDoc?.id === deletedId) setViewingDoc(null);
      if (editingDoc?.id === deletedId) {
        setEditingDoc(null);
        setDocModal(false);
      }
      setDeletingDoc(null);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete document');
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 sm:gap-4">
        <div className="min-w-0">
          <h1 className="text-[26px] sm:text-2xl font-bold leading-tight text-stone-900 dark:text-stone-50">
            {t('galleryTitle')}
          </h1>
          <p className="text-base sm:text-sm text-stone-500 dark:text-stone-400 mt-1 leading-relaxed">
            {t('gallerySub')}
          </p>
        </div>
        {(permissions.canManageDocuments || permissions.canManageGallery) && (
          <div className="grid grid-cols-1 min-[420px]:grid-cols-2 sm:flex items-center gap-2.5 sm:gap-2 w-full sm:w-auto">
            {permissions.canManageDocuments && (
              <Button variant="outline" onClick={openCreateDoc} className="w-full sm:w-auto">
                <FileText className="w-4 h-4 shrink-0" />
                <span className="truncate">{t('addDocumentBtn')}</span>
              </Button>
            )}
            {permissions.canManageGallery && (
              <Button onClick={openCreateMedia} className="w-full sm:w-auto">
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
          <div className="grid grid-cols-2 sm:flex items-center gap-2.5">
            {tab === 'gallery' ? (
              <Select
                aria-label="Filter by Media Type"
                value={mediaTypeFilter}
                onChange={(e) => setMediaTypeFilter(e.target.value as 'All' | MediaType)}
                className="w-full sm:w-36"
              >
                <option value="All">{lang === 'mr' ? 'सर्व प्रकार' : 'All Media'}</option>
                <option value="photo">{lang === 'mr' ? 'फोटो' : 'Photos'}</option>
                <option value="video">{lang === 'mr' ? 'व्हिडिओ' : 'Videos'}</option>
              </Select>
            ) : (
              <Select
                aria-label="Filter by Document Category"
                value={docCategoryFilter}
                onChange={(e) =>
                  setDocCategoryFilter(e.target.value as 'All' | MandalDocument['category'])
                }
                className="w-full sm:w-44"
              >
                <option value="All">{t('allCategories')}</option>
                {DOCUMENT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </Select>
            )}
            <Select
              aria-label="Filter by Year"
              value={yearFilter}
              onChange={(e) => setYearFilter(e.target.value)}
              className="w-full sm:w-32 font-mono"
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
              action={
                permissions.canManageGallery ? (
                  <Button onClick={openCreateMedia}>
                    <Plus className="w-4 h-4" />
                    {t('uploadMediaBtn')}
                  </Button>
                ) : undefined
              }
            />
          </Card>
        ) : (
          <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
            {pagedGallery.map((item, idx) => (
              <Reveal key={item.id} direction="up" delay={Math.min((idx % 6) * 55, 280)}>
              <Card interactive tilt className="overflow-hidden flex flex-col h-full">
                <button
                  type="button"
                  onClick={() => setLightbox(item)}
                  className="relative aspect-[4/3] w-full overflow-hidden bg-stone-100 dark:bg-stone-900 group cursor-pointer text-left"
                >
                  {item.mediaType === 'video' ? (
                    <div className="w-full h-full flex flex-col items-center justify-center bg-stone-900 text-amber-300 p-4 transition-transform duration-300 sm:group-hover:scale-105">
                      <Film className="w-10 h-10 mb-2" />
                      <span className="text-base sm:text-xs font-medium">Festival Video Clip</span>
                    </div>
                  ) : (
                    <>
                      <SafeImage
                        src={item.url}
                        alt={item.title}
                        className="w-full h-full object-cover transition-transform duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] sm:group-hover:scale-[1.07]"
                        fallbackTitle={item.title}
                      />
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 bg-gradient-to-t from-stone-950/75 via-stone-950/15 to-transparent opacity-0 sm:group-hover:opacity-100 transition-opacity duration-350"
                      />
                      <div
                        aria-hidden="true"
                        className="pointer-events-none hidden sm:flex absolute inset-x-0 bottom-0 p-3.5 items-end justify-between gap-2 translate-y-2 opacity-0 group-hover:translate-y-0 group-hover:opacity-100 transition-all duration-350 ease-[cubic-bezier(0.16,1,0.3,1)]"
                      >
                        <div className="min-w-0 text-white">
                          <p className="text-xs font-semibold truncate">{item.eventName}</p>
                          <p className="text-[11px] text-amber-200/95 truncate">{item.year}</p>
                        </div>
                        <span className="h-8 w-8 rounded-full bg-white/20 glass-warm text-white flex items-center justify-center shrink-0">
                          <Eye className="w-3.5 h-3.5" />
                        </span>
                      </div>
                    </>
                  )}
                </button>
                <CardContent className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div>
                    <div className="text-[15px] sm:text-xs text-saffron-700 dark:text-amber-400 font-medium">
                      <span className="font-mono tabular-nums">{item.year}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{item.eventName}</span>
                    </div>
                    <h3 className="text-[19px] sm:text-sm font-semibold text-stone-900 dark:text-stone-50 mt-1 leading-snug">
                      {item.title}
                    </h3>
                    {item.description && (
                      <p className="text-base sm:text-xs text-stone-500 dark:text-stone-400 mt-1.5 sm:mt-1 leading-relaxed line-clamp-2">
                        {item.description}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center justify-between pt-2.5 sm:pt-2 border-t border-stone-200/70 dark:border-stone-800 text-[15px] sm:text-[11px] text-stone-500">
                    <span className="truncate">By {item.uploadedBy}</span>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => setLightbox(item)}
                        className="h-12 w-12 sm:h-9 sm:w-9 text-stone-600 dark:text-stone-300"
                        aria-label={`View ${item.title}`}
                        title="Preview"
                      >
                        <Eye className="w-5 h-5 sm:w-3.5 sm:h-3.5" />
                      </Button>
                      {permissions.canManageGallery && (
                        <>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => openEditMedia(item)}
                            className="h-12 w-12 sm:h-9 sm:w-9 text-stone-700 hover:text-saffron-700 dark:text-stone-300 dark:hover:text-amber-400"
                            aria-label={`Edit ${item.title}`}
                            title="Edit"
                          >
                            <Pencil className="w-5 h-5 sm:w-3.5 sm:h-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => setDeletingMedia(item)}
                            className="h-12 w-12 sm:h-9 sm:w-9 text-red-600 hover:text-red-700 dark:text-red-400"
                            aria-label={`Delete ${item.title}`}
                            title="Delete"
                          >
                            <Trash2 className="w-5 h-5 sm:w-3.5 sm:h-3.5" />
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
              </Reveal>
            ))}
          </div>
          {galleryTotalPages > 1 && (
            <Card className="overflow-hidden">
              <PaginationBar
                page={safeGalleryPage}
                totalPages={galleryTotalPages}
                totalItems={filteredGallery.length}
                pageSize={GALLERY_PAGE_SIZE}
                onPageChange={setGalleryPage}
              />
            </Card>
          )}
          </div>
        )
      ) : (
        <Card>
          {filteredDocs.length === 0 ? (
            <EmptyState
              icon={<FileText className="w-5 h-5" />}
              title="No permissions or documents match"
              description="Store municipal NOCs, police permissions, insurance policies, and trust registrations."
              action={
                permissions.canManageDocuments ? (
                  <Button onClick={openCreateDoc}>
                    <Plus className="w-4 h-4" />
                    {t('addDocumentBtn')}
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <>
              {/* Mobile Document Cards */}
              <div className="md:hidden divide-y divide-stone-200/70 dark:divide-stone-800/80">
                {pagedDocs.map((doc) => {
                  const expired = isDocumentExpired(doc.expiryDate);
                  return (
                    <div key={doc.id} className="px-4 py-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-2.5">
                        <button
                          type="button"
                          onClick={() => setViewingDoc(doc)}
                          className="min-w-0 text-left cursor-pointer"
                        >
                          <p className="text-[19px] font-semibold text-stone-900 dark:text-stone-100 leading-snug">
                            {doc.title}
                          </p>
                          <p className="font-mono tabular-nums text-[15px] text-saffron-700 dark:text-amber-400 mt-0.5">
                            {doc.documentNo}
                          </p>
                        </button>
                        <span className="font-mono tabular-nums text-[15px] font-semibold text-stone-500 shrink-0">
                          {doc.year}
                        </span>
                      </div>
                      <div className="text-[15px] text-stone-600 dark:text-stone-300 space-y-1 leading-relaxed">
                        <p className="text-stone-500 dark:text-stone-400">
                          <span>{doc.category}</span>
                          <span aria-hidden="true"> · </span>
                          <span className="font-medium text-stone-700 dark:text-stone-200">
                            {doc.issuedBy}
                          </span>
                        </p>
                        <p className="font-mono tabular-nums text-sm text-stone-500">
                          Issued: {formatDate(doc.issueDate)}
                          {doc.expiryDate ? (
                            <>
                              <span aria-hidden="true"> · </span>
                              <span
                                className={
                                  expired
                                    ? 'text-red-600 dark:text-red-400 font-semibold'
                                    : 'text-emerald-700 dark:text-emerald-400'
                                }
                              >
                                {expired ? 'Expired: ' : 'Valid till: '}
                                {formatDate(doc.expiryDate)}
                              </span>
                            </>
                          ) : null}
                        </p>
                        {doc.notes && <p className="text-stone-500 pt-0.5 line-clamp-2">{doc.notes}</p>}
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => setViewingDoc(doc)}
                          className="h-12 w-12 text-stone-700 dark:text-stone-300"
                          aria-label={`View ${doc.title}`}
                        >
                          <Eye className="w-5 h-5" />
                        </Button>
                        {doc.fileUrl && isSafeHref(doc.fileUrl) && (
                          <a
                            href={doc.fileUrl}
                            download={doc.fileName || `${doc.documentNo}.pdf`}
                            className="inline-flex items-center gap-2 px-4 h-12 rounded-lg border border-stone-200 dark:border-stone-700 text-base font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-stone-800"
                          >
                            <Download className="w-5 h-5" />
                            Download
                          </a>
                        )}
                        {permissions.canManageDocuments && (
                          <>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => openEditDoc(doc)}
                              className="h-12 w-12 text-stone-700 hover:text-saffron-700 dark:text-stone-300 dark:hover:text-amber-400"
                              aria-label={`Edit ${doc.title}`}
                            >
                              <Pencil className="w-5 h-5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => setDeletingDoc(doc)}
                              className="h-12 w-12 text-red-600 hover:text-red-700 dark:text-red-400"
                              aria-label={`Delete ${doc.title}`}
                            >
                              <Trash2 className="w-5 h-5" />
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Documents Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-stone-200/80 dark:border-stone-800 text-xs font-medium text-stone-500 dark:text-stone-400">
                      <th className="py-3 px-5">{t('colDocRef')}</th>
                      <th className="py-3 px-4">{t('colCategoryYear')}</th>
                      <th className="py-3 px-4">{t('colAuthority')}</th>
                      <th className="py-3 px-4">{t('colIssuedValid')}</th>
                      <th className="py-3 px-5 text-right">{t('actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200/70 dark:divide-stone-800/80 text-sm">
                    {pagedDocs.map((doc) => {
                      const expired = isDocumentExpired(doc.expiryDate);
                      return (
                        <tr key={doc.id} className="premium-table-row">
                          <td className="py-3 px-5">
                            <button
                              type="button"
                              onClick={() => setViewingDoc(doc)}
                              className="text-left group cursor-pointer"
                            >
                              <div className="font-medium text-stone-900 dark:text-stone-100 group-hover:text-saffron-700 dark:group-hover:text-amber-400 transition-colors">
                                {doc.title}
                              </div>
                              <div className="font-mono tabular-nums text-xs text-saffron-700 dark:text-amber-400">
                                {doc.documentNo}
                              </div>
                            </button>
                            {doc.notes && (
                              <p className="text-xs text-stone-500 mt-0.5 max-w-md line-clamp-1">
                                {doc.notes}
                              </p>
                            )}
                          </td>
                          <td className="py-3 px-4 text-xs">
                            <div className="text-stone-700 dark:text-stone-200 font-medium">
                              {doc.category}
                            </div>
                            <div className="font-mono tabular-nums text-stone-500">{doc.year}</div>
                          </td>
                          <td className="py-3 px-4 text-xs text-stone-700 dark:text-stone-300">
                            {doc.issuedBy}
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-xs text-stone-600 dark:text-stone-400 whitespace-nowrap">
                            <div>{formatDate(doc.issueDate)}</div>
                            {doc.expiryDate && (
                              <div
                                className={
                                  expired
                                    ? 'text-red-600 dark:text-red-400 font-medium'
                                    : 'text-emerald-700 dark:text-emerald-400'
                                }
                              >
                                {expired ? 'Expired: ' : 'Valid till: '}
                                {formatDate(doc.expiryDate)}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-5">
                            <div className="flex items-center justify-end gap-1">
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => setViewingDoc(doc)}
                                className="h-9 w-9 text-stone-600 dark:text-stone-300"
                                aria-label={`View ${doc.title}`}
                                title="View Details"
                              >
                                <Eye className="w-4 h-4" />
                              </Button>
                              {doc.fileUrl && isSafeHref(doc.fileUrl) && (
                                <a
                                  href={doc.fileUrl}
                                  download={doc.fileName || `${doc.documentNo}.pdf`}
                                  className="inline-flex items-center justify-center h-9 w-9 rounded-lg hover:bg-stone-100 dark:hover:bg-stone-800 text-stone-700 dark:text-stone-300"
                                  title="Download Attachment"
                                  aria-label={`Download ${doc.title}`}
                                >
                                  <Download className="w-4 h-4" />
                                </a>
                              )}
                              {permissions.canManageDocuments && (
                                <>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    onClick={() => openEditDoc(doc)}
                                    className="h-9 w-9 text-stone-700 hover:text-saffron-700 dark:text-stone-300 dark:hover:text-amber-400"
                                    aria-label={`Edit ${doc.title}`}
                                    title="Edit Document"
                                  >
                                    <Pencil className="w-4 h-4" />
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    onClick={() => setDeletingDoc(doc)}
                                    className="h-9 w-9 text-red-600 hover:text-red-700 dark:text-red-400"
                                    aria-label={`Delete ${doc.title}`}
                                    title="Delete Document"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </Button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <PaginationBar
                page={safeDocPage}
                totalPages={docTotalPages}
                totalItems={filteredDocs.length}
                pageSize={DOC_PAGE_SIZE}
                onPageChange={setDocPage}
              />
            </>
          )}
        </Card>
      )}

      {/* Lightbox Preview Modal (Gallery Read + Quick Edit/Delete) */}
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
        <AnimatePresence mode="wait">
        {lightbox && (
          <motion.div
            key={lightbox.id}
            initial={{ opacity: 0, scale: 0.95, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 6 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="space-y-4"
          >
            {lightbox.mediaType === 'video' ? (
              <div className="p-6 rounded-lg bg-stone-100 dark:bg-stone-900 text-center space-y-2.5">
                <Film className="w-10 h-10 mx-auto text-saffron-600" />
                <p className="text-base sm:text-sm font-medium">External Video Link</p>
                {isSafeHref(lightbox.url) ? (
                  <a
                    href={lightbox.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-[15px] sm:text-xs text-saffron-700 dark:text-amber-400 hover:underline break-all"
                  >
                    <span>{lightbox.url}</span>
                    <ExternalLink className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                  </a>
                ) : (
                  <p className="text-[15px] sm:text-xs text-stone-500">Video link unavailable</p>
                )}
              </div>
            ) : (
              <div className="relative group/lightbox rounded-xl overflow-hidden bg-stone-950/5 dark:bg-stone-950/40">
                <SafeImage
                  src={lightbox.url}
                  alt={lightbox.title}
                  priority
                  className="w-full max-h-[65vh] object-contain"
                  fallbackTitle={lightbox.title}
                />
                {canNavigateLightbox && (
                  <>
                    <button
                      type="button"
                      onClick={showPrevMedia}
                      aria-label="Previous media"
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 h-11 w-11 sm:h-10 sm:w-10 rounded-full bg-stone-950/60 hover:bg-stone-950/80 text-white glass-warm flex items-center justify-center shadow-lg transition-all active:scale-95 cursor-pointer"
                    >
                      <ChevronLeft className="w-5 h-5" />
                    </button>
                    <button
                      type="button"
                      onClick={showNextMedia}
                      aria-label="Next media"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 h-11 w-11 sm:h-10 sm:w-10 rounded-full bg-stone-950/60 hover:bg-stone-950/80 text-white glass-warm flex items-center justify-center shadow-lg transition-all active:scale-95 cursor-pointer"
                    >
                      <ChevronRight className="w-5 h-5" />
                    </button>
                    <span className="absolute bottom-2.5 right-3 rounded-full bg-stone-950/65 text-white glass-warm px-2.5 py-1 text-[11px] font-mono tabular-nums">
                      {lightboxIndex + 1} / {filteredGallery.length}
                    </span>
                  </>
                )}
              </div>
            )}
            {lightbox.description && (
              <p className="text-base sm:text-sm text-stone-600 dark:text-stone-300 leading-relaxed">{lightbox.description}</p>
            )}
            {canNavigateLightbox && lightbox.mediaType === 'video' && (
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-stone-200/70 dark:border-stone-800">
                <Button variant="outline" size="sm" onClick={showPrevMedia}>
                  <ChevronLeft className="w-4 h-4" />
                  Previous
                </Button>
                <span className="font-mono tabular-nums text-xs text-stone-500">
                  {lightboxIndex + 1} / {filteredGallery.length}
                </span>
                <Button variant="outline" size="sm" onClick={showNextMedia}>
                  Next
                  <ChevronRight className="w-4 h-4" />
                </Button>
              </div>
            )}
            {permissions.canManageGallery && (
              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-3 border-t border-stone-200/70 dark:border-stone-800">
                <Button
                  variant="outline"
                  onClick={() => setDeletingMedia(lightbox)}
                  className="w-full sm:w-auto text-red-600 hover:text-red-700 dark:text-red-400"
                >
                  <Trash2 className="w-4 h-4" />
                  {lang === 'mr' ? 'हटवा' : 'Delete'}
                </Button>
                <Button onClick={() => openEditMedia(lightbox)} className="w-full sm:w-auto">
                  <Pencil className="w-4 h-4" />
                  {lang === 'mr' ? 'संपादित करा' : 'Edit Item'}
                </Button>
              </div>
            )}
          </motion.div>
        )}
        </AnimatePresence>
      </Modal>

      {/* Document / Permission Detail Modal (Read + Quick Edit/Delete) */}
      <Modal
        open={Boolean(viewingDoc)}
        onClose={() => setViewingDoc(null)}
        title={viewingDoc?.title || 'Document Details'}
        subtitle={
          viewingDoc
            ? `${viewingDoc.category} · ${viewingDoc.year} · ${viewingDoc.documentNo}`
            : undefined
        }
        maxWidth="lg"
      >
        {viewingDoc && (
          <div className="space-y-4">
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-3 text-base sm:text-sm border-b border-stone-200/70 dark:border-stone-800 pb-4">
              <div>
                <dt className="text-sm sm:text-xs text-stone-500">Reference / Permit Number</dt>
                <dd className="font-mono tabular-nums font-semibold sm:font-medium text-saffron-700 dark:text-amber-400 mt-0.5">
                  {viewingDoc.documentNo}
                </dd>
              </div>
              <div>
                <dt className="text-sm sm:text-xs text-stone-500">Category &amp; Year</dt>
                <dd className="font-medium text-stone-900 dark:text-stone-100 mt-0.5">
                  {viewingDoc.category} · <span className="font-mono tabular-nums">{viewingDoc.year}</span>
                </dd>
              </div>
              <div>
                <dt className="text-sm sm:text-xs text-stone-500">Issuing Authority</dt>
                <dd className="font-medium text-stone-900 dark:text-stone-100 mt-0.5">
                  {viewingDoc.issuedBy}
                </dd>
              </div>
              <div>
                <dt className="text-sm sm:text-xs text-stone-500">Issue &amp; Validity Dates</dt>
                <dd className="font-mono tabular-nums text-[15px] sm:text-xs text-stone-700 dark:text-stone-300 mt-1">
                  Issued: {formatDate(viewingDoc.issueDate)}
                  {viewingDoc.expiryDate ? (
                    <span
                      className={
                        isDocumentExpired(viewingDoc.expiryDate)
                          ? ' block text-red-600 dark:text-red-400 font-semibold mt-0.5'
                          : ' block text-emerald-700 dark:text-emerald-400 mt-0.5'
                      }
                    >
                      {isDocumentExpired(viewingDoc.expiryDate) ? 'Expired: ' : 'Valid till: '}
                      {formatDate(viewingDoc.expiryDate)}
                    </span>
                  ) : null}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-sm sm:text-xs text-stone-500">Archived By</dt>
                <dd className="text-[15px] sm:text-xs text-stone-600 dark:text-stone-400 mt-0.5">
                  {viewingDoc.uploadedBy}
                </dd>
              </div>
            </dl>

            {viewingDoc.notes && (
              <div>
                <p className="text-sm sm:text-xs font-medium text-stone-500 mb-1">Notes</p>
                <p className="text-base sm:text-sm text-stone-700 dark:text-stone-300 leading-relaxed whitespace-pre-wrap">
                  {viewingDoc.notes}
                </p>
              </div>
            )}

            {viewingDoc.fileUrl && isSafeHref(viewingDoc.fileUrl) && (
              <div className="space-y-2.5">
                {isImageAttachment(viewingDoc.fileUrl, viewingDoc.fileName) && (
                  <SafeImage
                    src={viewingDoc.fileUrl}
                    alt={viewingDoc.title}
                    className="w-full max-h-[50vh] object-contain rounded-lg border border-stone-200/80 dark:border-stone-800 bg-stone-50 dark:bg-stone-900"
                    fallbackTitle={viewingDoc.fileName || viewingDoc.title}
                  />
                )}
                <div className="flex flex-wrap items-center justify-between gap-2.5 p-3 rounded-lg border border-stone-200/80 dark:border-stone-800 bg-stone-50/70 dark:bg-stone-900/40">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileText className="w-5 h-5 sm:w-4 sm:h-4 text-saffron-600 shrink-0" />
                    <span className="text-[15px] sm:text-xs font-medium text-stone-700 dark:text-stone-200 truncate">
                      {viewingDoc.fileName || `${viewingDoc.documentNo}.pdf`}
                    </span>
                  </div>
                  <a
                    href={viewingDoc.fileUrl}
                    download={viewingDoc.fileName || `${viewingDoc.documentNo}.pdf`}
                    className="inline-flex items-center gap-2 px-4 sm:px-3 h-12 sm:h-9 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-base sm:text-xs font-semibold sm:font-medium text-stone-800 dark:text-stone-100 hover:bg-stone-50 dark:hover:bg-stone-800 shrink-0"
                  >
                    <Download className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                    Download
                  </a>
                </div>
              </div>
            )}

            {permissions.canManageDocuments && (
              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-3 border-t border-stone-200/70 dark:border-stone-800">
                <Button
                  variant="outline"
                  onClick={() => setDeletingDoc(viewingDoc)}
                  className="w-full sm:w-auto text-red-600 hover:text-red-700 dark:text-red-400"
                >
                  <Trash2 className="w-4 h-4" />
                  {lang === 'mr' ? 'हटवा' : 'Delete'}
                </Button>
                <Button onClick={() => openEditDoc(viewingDoc)} className="w-full sm:w-auto">
                  <Pencil className="w-4 h-4" />
                  {lang === 'mr' ? 'संपादित करा' : 'Edit Document'}
                </Button>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Create / Edit Media Modal */}
      <Modal
        open={mediaModal}
        onClose={() => {
          setMediaModal(false);
          setEditingMedia(null);
        }}
        title={editingMedia ? 'Edit Gallery Item' : 'Upload Festival Photo or Video'}
        subtitle="Organize your digital archive by year and program."
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5">
            <Button
              variant="outline"
              onClick={() => {
                setMediaModal(false);
                setEditingMedia(null);
              }}
              className="w-full sm:w-auto"
            >
              {t('cancel')}
            </Button>
            <Button type="submit" form="gallery-media-form" disabled={submitting} className="w-full sm:w-auto">
              {submitting
                ? t('saving')
                : editingMedia
                  ? lang === 'mr'
                    ? 'बदल जतन करा'
                    : 'Update Item'
                  : lang === 'mr'
                    ? 'संग्रहात जतन करा'
                    : 'Save to Archive'}
            </Button>
          </div>
        }
      >
        <form id="gallery-media-form" onSubmit={submitMedia} noValidate className="space-y-4">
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
                <p className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5 sm:mt-1">{mediaErrors.title}</p>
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
                <p className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5 sm:mt-1">{mediaErrors.year}</p>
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
                <p className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5 sm:mt-1">
                  {mediaErrors.eventName}
                </p>
              )}
            </div>
          </div>

          {mediaForm.mediaType === 'photo' ? (
            <div className="space-y-2.5">
              <Label htmlFor="gal-file">Upload Photo or Capture via Camera (auto-compressed · up to 15 MB)</Label>
              {mediaForm.url && isSafeHref(mediaForm.url) && (
                <div className="flex items-center gap-3 p-2.5 rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50/70 dark:bg-stone-900/40">
                  <SafeImage
                    src={mediaForm.url}
                    alt="Preview"
                    className="w-16 h-12 rounded object-cover shrink-0 bg-stone-200 dark:bg-stone-800"
                    fallbackTitle={mediaForm.title || 'Photo'}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] sm:text-xs font-medium text-stone-700 dark:text-stone-200 truncate">
                      {mediaForm.url.startsWith('data:') ? 'Uploaded image ready' : mediaForm.url}
                    </p>
                    <p className="text-sm sm:text-[11px] text-stone-500">Choose a new file below to replace</p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => setMediaForm((p) => ({ ...p, url: '' }))}
                    className="h-11 w-11 sm:h-9 sm:w-9 text-stone-500 hover:text-red-600 shrink-0"
                    aria-label="Clear selected image"
                  >
                    <X className="w-5 h-5 sm:w-4 sm:h-4" />
                  </Button>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2.5">
                <label
                  htmlFor="gal-file"
                  className="inline-flex items-center justify-center gap-2 px-4 sm:px-3.5 min-h-[48px] sm:min-h-0 sm:h-10 flex-1 sm:flex-initial rounded-lg border border-stone-300 dark:border-stone-700 text-base sm:text-xs font-semibold sm:font-medium cursor-pointer hover:bg-stone-50 dark:hover:bg-stone-800"
                >
                  <Upload className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                  Choose Image
                </label>
                <label
                  htmlFor="gal-camera"
                  className="inline-flex items-center justify-center gap-2 px-4 sm:px-3.5 min-h-[48px] sm:min-h-0 sm:h-10 flex-1 sm:flex-initial rounded-lg border border-saffron-300 dark:border-amber-700/60 bg-saffron-50/70 dark:bg-saffron-600/15 text-saffron-700 dark:text-amber-300 text-base sm:text-xs font-semibold sm:font-medium cursor-pointer hover:bg-saffron-100/70 dark:hover:bg-saffron-600/25"
                >
                  <Camera className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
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
                <span className="text-[15px] sm:text-xs text-stone-500 w-full sm:w-auto">
                  or paste an https:// URL below
                </span>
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
                <p className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5 sm:mt-1">{mediaErrors.url}</p>
              )}
            </div>
          ) : (
            <div>
              <Label htmlFor="gal-url">Video URL (https://) *</Label>
              <Input
                id="gal-url"
                type="url"
                required
                value={mediaForm.url.startsWith('data:') ? '' : mediaForm.url}
                onChange={(e) => {
                  setMediaForm({ ...mediaForm, url: e.target.value });
                  if (mediaErrors.url) setMediaErrors((p) => ({ ...p, url: '' }));
                }}
                placeholder="https://..."
              />
              {mediaErrors.url && (
                <p className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5 sm:mt-1">{mediaErrors.url}</p>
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

        </form>
      </Modal>

      {/* Create / Edit Permission & Document Modal */}
      <Modal
        open={docModal}
        onClose={() => {
          setDocModal(false);
          setEditingDoc(null);
        }}
        title={editingDoc ? 'Edit Permission / Official Document' : 'Archive Permission / Official Document'}
        subtitle="Store and update NOC permits, police permissions, registrations, insurance, and bills."
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5">
            <Button
              variant="outline"
              onClick={() => {
                setDocModal(false);
                setEditingDoc(null);
              }}
              className="w-full sm:w-auto"
            >
              {t('cancel')}
            </Button>
            <Button type="submit" form="gallery-doc-form" disabled={submitting} className="w-full sm:w-auto">
              {submitting
                ? t('saving')
                : editingDoc
                  ? lang === 'mr'
                    ? 'बदल जतन करा'
                    : 'Update Document'
                  : t('save')}
            </Button>
          </div>
        }
      >
        <form id="gallery-doc-form" onSubmit={submitDoc} noValidate className="space-y-4">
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
                placeholder="e.g. Municipal Mandap Permission & Traffic NOC"
              />
              {docErrors.title && (
                <p className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5 sm:mt-1">{docErrors.title}</p>
              )}
            </div>
            <div>
              <Label htmlFor="doc-cat">Category *</Label>
              <Select
                id="doc-cat"
                value={docForm.category}
                onChange={(e) =>
                  setDocForm({ ...docForm, category: e.target.value as MandalDocument['category'] })
                }
              >
                {DOCUMENT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </Select>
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
                <p className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5 sm:mt-1">{docErrors.year}</p>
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
                placeholder="e.g. SMKC/NOC/2026/104"
              />
              {docErrors.documentNo && (
                <p className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5 sm:mt-1">{docErrors.documentNo}</p>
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
                <p className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5 sm:mt-1">{docErrors.issuedBy}</p>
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
                <p className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5 sm:mt-1">{docErrors.issueDate}</p>
              )}
            </div>
            <div>
              <Label htmlFor="doc-exp">Expiry Date (Optional)</Label>
              <Input
                id="doc-exp"
                type="date"
                value={docForm.expiryDate}
                onChange={(e) => {
                  setDocForm({ ...docForm, expiryDate: e.target.value });
                  if (docErrors.expiryDate) setDocErrors((p) => ({ ...p, expiryDate: '' }));
                }}
              />
              {docErrors.expiryDate && (
                <p className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5 sm:mt-1">{docErrors.expiryDate}</p>
              )}
            </div>
          </div>

          <div className="space-y-2.5">
            <Label htmlFor="doc-file">Attach Scanned PDF or Photo (Optional · images auto-compressed)</Label>
            <div className="flex flex-wrap items-center gap-2.5">
              <label
                htmlFor="doc-file"
                className="inline-flex items-center justify-center gap-2 px-4 sm:px-3.5 min-h-[48px] sm:min-h-0 sm:h-10 flex-1 sm:flex-initial rounded-lg border border-stone-300 dark:border-stone-700 text-base sm:text-xs font-semibold sm:font-medium cursor-pointer hover:bg-stone-50 dark:hover:bg-stone-800"
              >
                <Upload className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                Attach File
              </label>
              <label
                htmlFor="doc-camera"
                className="inline-flex items-center justify-center gap-2 px-4 sm:px-3.5 min-h-[48px] sm:min-h-0 sm:h-10 flex-1 sm:flex-initial rounded-lg border border-saffron-300 dark:border-amber-700/60 bg-saffron-50/70 dark:bg-saffron-600/15 text-saffron-700 dark:text-amber-300 text-base sm:text-xs font-semibold sm:font-medium cursor-pointer hover:bg-saffron-100/70 dark:hover:bg-saffron-600/25"
              >
                <Camera className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                Scan Camera
              </label>
            </div>
            {(docForm.fileUrl || docForm.fileName) && (
              <div className="flex items-center justify-between gap-2 px-3 py-2.5 sm:py-2 rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50/70 dark:bg-stone-900/40">
                <span className="text-[15px] sm:text-xs text-stone-700 dark:text-stone-200 truncate">
                  {docForm.fileName || 'Attached file ready'}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => setDocForm((p) => ({ ...p, fileUrl: '', fileName: '' }))}
                  className="h-11 w-11 sm:h-8 sm:w-8 text-stone-500 hover:text-red-600 shrink-0"
                  aria-label="Remove attachment"
                >
                  <X className="w-5 h-5 sm:w-3.5 sm:h-3.5" />
                </Button>
              </div>
            )}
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
