'use client';

import clsx from 'clsx';
import React, { useLayoutEffect, useRef, useState } from 'react';
import {
  MdBookmarkRemove,
  MdCheckCircleOutline,
  MdCollectionsBookmark,
  MdDelete,
  MdInfoOutline,
  MdLabelOutline,
  MdOpenInNew,
  MdWifiTethering,
} from 'react-icons/md';

import { LuFolderMinus, LuFolderPlus } from 'react-icons/lu';
import type { Book } from '@/types/book';
import type { BookshelfDefinition } from '@/types/bookshelf';
import { useThemeStore } from '@/store/themeStore';
import { useTranslation } from '@/hooks/useTranslation';
import { useKeyDownActions } from '@/hooks/useKeyDownActions';
import { Overlay } from '@/components/Overlay';
import ModalPortal from '@/components/ModalPortal';
import { getContextMenuPosition } from './BookContextMenuPopup';

const VIEWPORT_PADDING = 8;

export interface BookContextMenuProps {
  book: Book;
  position: { x: number; y: number };
  isSelected?: boolean;
  /** Current shelf when removing from this shelf is supported (`default` or a manual shelf). */
  currentShelf?: BookshelfDefinition;
  onOpen?: (book: Book) => void;
  onAssignShelves: (book: Book) => void;
  onRemoveFromShelf?: (book: Book) => void;
  onGroup?: (book: Book) => void;
  onUngroup?: (book: Book) => void;
  onTag?: (book: Book) => void;
  onStatus?: (book: Book) => void;
  onSendNearby?: (book: Book) => void;
  onShowDetails: (book: Book) => void;
  onSelect: (book: Book) => void;
  onDelete: (book: Book) => void;
  onClose: () => void;
}

const BookContextMenu: React.FC<BookContextMenuProps> = ({
  book,
  position,
  isSelected = false,
  currentShelf,
  onOpen,
  onAssignShelves,
  onRemoveFromShelf,
  onGroup,
  onUngroup,
  onTag,
  onStatus,
  onSendNearby,
  onShowDetails,
  onSelect,
  onDelete,
  onClose,
}) => {
  const _ = useTranslation();
  const { safeAreaInsets: insets, navigationBarInsets: buttons } = useThemeStore();
  const menuRef = useRef<HTMLDivElement>(null);
  const openedAtRef = useRef(Date.now());
  const [placement, setPlacement] = useState<{ left: number; top: number } | null>(null);

  const isTouchReleaseGuardActive = () => Date.now() - openedAtRef.current < 350;

  const handleDismiss = () => {
    if (isTouchReleaseGuardActive()) return;
    onClose();
  };

  useKeyDownActions({
    onCancel: onClose,
    elementRef: menuRef,
  });

  useLayoutEffect(() => {
    if (!menuRef.current) return;
    const { width, height } = menuRef.current.getBoundingClientRect();
    setPlacement(
      getContextMenuPosition(
        position,
        { width, height },
        {
          left: VIEWPORT_PADDING + (insets?.left ?? 0) + (buttons?.left ?? 0),
          top: VIEWPORT_PADDING + (insets?.top ?? 0),
          right:
            window.innerWidth - VIEWPORT_PADDING - (insets?.right ?? 0) - (buttons?.right ?? 0),
          bottom:
            window.innerHeight - VIEWPORT_PADDING - (insets?.bottom ?? 0) - (buttons?.bottom ?? 0),
        },
        getComputedStyle(menuRef.current).direction === 'rtl',
      ),
    );
    menuRef.current.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
  }, [position, insets, buttons]);

  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') {
      return;
    }
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [],
    );
    if (!items.length) return;
    e.preventDefault();
    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Home') {
      items[0]?.focus();
    } else if (e.key === 'End') {
      items[items.length - 1]?.focus();
    } else if (e.key === 'ArrowDown') {
      items[(currentIndex + 1 + items.length) % items.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      items[(currentIndex - 1 + items.length) % items.length]?.focus();
    }
  };

  const runAndClose = (action: () => void) => {
    if (isTouchReleaseGuardActive()) return;
    onClose();
    action();
  };

  const suppressContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <ModalPortal showOverlay={false}>
      <div className='fixed inset-0' onContextMenu={suppressContextMenu}>
        <Overlay onDismiss={handleDismiss} className='z-0' />
        <div
          ref={menuRef}
          role='menu'
          aria-label={_('Book actions')}
          onKeyDown={handleMenuKeyDown}
          onContextMenu={suppressContextMenu}
          className={clsx(
            'no-context-menu eink-bordered border-base-300/80 bg-base-100 text-base-content',
            'absolute z-[1] w-60 max-w-[calc(100vw-16px)] rounded-xl border p-1.5 shadow-xl',
            !placement && 'invisible',
          )}
          style={{ left: placement?.left ?? 0, top: placement?.top ?? 0 }}
        >
        <div
          dir='auto'
          className='border-base-300/60 text-base-content/65 mb-1 line-clamp-1 border-b px-2.5 py-1.5 text-xs font-semibold'
          title={book.title}
        >
          {book.title}
        </div>
        {onOpen && (
          <button
            type='button'
            role='menuitem'
            onClick={() => runAndClose(() => onOpen(book))}
            className='hover:bg-base-200 focus-visible:bg-base-200 flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-sm font-medium focus:outline-hidden'
          >
            <MdOpenInNew aria-hidden='true' className='h-4 w-4 shrink-0' />
            <span className='truncate'>{_('Open')}</span>
          </button>
        )}
        <button
          type='button'
          role='menuitem'
          onClick={() => runAndClose(() => onAssignShelves(book))}
          className='hover:bg-base-200 focus-visible:bg-base-200 flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-sm font-medium focus:outline-hidden'
        >
          <MdCollectionsBookmark aria-hidden='true' className='h-4 w-4 shrink-0' />
          <span className='truncate'>{_('Add to shelves...')}</span>
        </button>

        {currentShelf && onRemoveFromShelf && (
          <button
            type='button'
            role='menuitem'
            onClick={() => runAndClose(() => onRemoveFromShelf(book))}
            className='hover:bg-base-200 focus-visible:bg-base-200 flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-sm font-medium focus:outline-hidden'
          >
            <MdBookmarkRemove aria-hidden='true' className='h-4 w-4 shrink-0' />
            <span className='truncate'>{_('Remove from this shelf')}</span>
          </button>
        )}

        {book.groupId || book.groupName
          ? onUngroup && (
              <button
                type='button'
                role='menuitem'
                onClick={() => runAndClose(() => onUngroup(book))}
                className='hover:bg-base-200 focus-visible:bg-base-200 flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-sm font-medium focus:outline-hidden'
              >
                <LuFolderMinus aria-hidden='true' className='h-4 w-4 shrink-0' />
                <span className='truncate'>{_('Remove from group')}</span>
              </button>
            )
          : onGroup && (
              <button
                type='button'
                role='menuitem'
                onClick={() => runAndClose(() => onGroup(book))}
                className='hover:bg-base-200 focus-visible:bg-base-200 flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-sm font-medium focus:outline-hidden'
              >
                <LuFolderPlus aria-hidden='true' className='h-4 w-4 shrink-0' />
                <span className='truncate'>{_('Add to group...')}</span>
              </button>
            )}

        {onTag && (
          <button
            type='button'
            role='menuitem'
            onClick={() => runAndClose(() => onTag(book))}
            className='hover:bg-base-200 focus-visible:bg-base-200 flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-sm font-medium focus:outline-hidden'
          >
            <MdLabelOutline aria-hidden='true' className='h-4 w-4 shrink-0' />
            <span className='truncate'>{_('Tag')}</span>
          </button>
        )}

        {onStatus && (
          <button
            type='button'
            role='menuitem'
            onClick={() => runAndClose(() => onStatus(book))}
            className='hover:bg-base-200 focus-visible:bg-base-200 flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-sm font-medium focus:outline-hidden'
          >
            <MdCheckCircleOutline aria-hidden='true' className='h-4 w-4 shrink-0' />
            <span className='truncate'>{_('Status')}</span>
          </button>
        )}

        {onSendNearby && (
          <button
            type='button'
            role='menuitem'
            onClick={() => runAndClose(() => onSendNearby(book))}
            className='hover:bg-base-200 focus-visible:bg-base-200 flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-sm font-medium focus:outline-hidden'
          >
            <MdWifiTethering aria-hidden='true' className='h-4 w-4 shrink-0' />
            <span className='truncate'>{_('Send to Nearby Device')}</span>
          </button>
        )}

        <button
          type='button'
          role='menuitem'
          onClick={() => runAndClose(() => onShowDetails(book))}
          className='hover:bg-base-200 focus-visible:bg-base-200 flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-sm font-medium focus:outline-hidden'
        >
          <MdInfoOutline aria-hidden='true' className='h-4 w-4 shrink-0' />
          <span className='truncate'>{_('Book details')}</span>
        </button>

        <button
          type='button'
          role='menuitem'
          onClick={() => runAndClose(() => onSelect(book))}
          className='hover:bg-base-200 focus-visible:bg-base-200 flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-sm font-medium focus:outline-hidden'
        >
          <MdCheckCircleOutline aria-hidden='true' className='h-4 w-4 shrink-0' />
          <span className='truncate'>{isSelected ? _('Deselect') : _('Select')}</span>
        </button>

        <div className='border-base-300/60 my-1 border-t' role='separator' />

        <button
          type='button'
          role='menuitem'
          onClick={() => runAndClose(() => onDelete(book))}
          className='text-error hover:bg-error/10 focus-visible:bg-error/10 flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-sm font-medium focus:outline-hidden'
        >
          <MdDelete aria-hidden='true' className='h-4 w-4 shrink-0' />
          <span className='truncate'>{_('Delete book')}</span>
        </button>
        </div>
      </div>
    </ModalPortal>
  );
};

export default BookContextMenu;
