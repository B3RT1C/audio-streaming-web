import { DestroyRef, Directive, ElementRef, inject, NgZone } from '@angular/core';

/**
 * Scrollable strips without a visible bar. The mouse drags them; the wheel
 * scrolls them; a finger keeps the native pan. A real click still activates
 * the child button.
 */
@Directive({
  selector: '.hit-row, .side-lists',
})
export class DragScroll {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly zone = inject(NgZone);
  private startPointer = 0;
  private startScroll = 0;
  private pointerId = -1;
  private dragging = false;
  private suppressClick = false;
  private active = false;

  constructor() {
    const node = this.host.nativeElement;
    node.addEventListener('click', this.onClick, true);
    node.addEventListener('wheel', this.onWheel, { passive: false });
    this.zone.runOutsideAngular(() => {
      node.addEventListener('pointerdown', this.onPointerDown);
    });
    inject(DestroyRef).onDestroy(() => {
      node.removeEventListener('click', this.onClick, true);
      node.removeEventListener('wheel', this.onWheel);
      node.removeEventListener('pointerdown', this.onPointerDown);
      this.unbind();
    });
  }

  private get vertical(): boolean {
    return this.host.nativeElement.classList.contains('side-lists');
  }

  private readonly onClick = (event: Event): void => {
    if (!this.suppressClick) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    this.suppressClick = false;
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    // Fingers already pan the overflow row; capturing them would block the page scroll.
    if (event.pointerType === 'touch' || event.button !== 0) {
      return;
    }
    const node = this.host.nativeElement;
    const max = this.vertical ? node.scrollHeight - node.clientHeight : node.scrollWidth - node.clientWidth;
    if (max <= 1) {
      return;
    }
    this.suppressClick = false;
    this.pointerId = event.pointerId;
    this.startPointer = this.vertical ? event.clientY : event.clientX;
    this.startScroll = this.vertical ? node.scrollTop : node.scrollLeft;
    this.dragging = false;
    this.bind();
  }

  private readonly onWheel = (event: WheelEvent): void => {
    const node = this.host.nativeElement;
    const vertical = this.vertical;
    // A vertical wheel over a sideways shelf still scrolls the page.
    if (!vertical && !event.shiftKey && Math.abs(event.deltaY) >= Math.abs(event.deltaX)) {
      return;
    }
    const delta = vertical ? event.deltaY || event.deltaX : event.shiftKey ? event.deltaY : event.deltaX || event.deltaY;
    const max = vertical ? node.scrollHeight - node.clientHeight : node.scrollWidth - node.clientWidth;
    if (max <= 1 || delta === 0) {
      return;
    }
    const current = vertical ? node.scrollTop : node.scrollLeft;
    const next = Math.min(max, Math.max(0, current + delta));
    if (next === current) {
      return;
    }
    event.preventDefault();
    if (vertical) {
      node.scrollTop = next;
    } else {
      node.scrollLeft = next;
    }
  };

  private bind(): void {
    if (this.active) {
      return;
    }
    this.active = true;
    document.addEventListener('pointermove', this.onMove);
    document.addEventListener('pointerup', this.onUp);
    document.addEventListener('pointercancel', this.onUp);
  }

  private unbind(): void {
    if (!this.active) {
      return;
    }
    this.active = false;
    document.removeEventListener('pointermove', this.onMove);
    document.removeEventListener('pointerup', this.onUp);
    document.removeEventListener('pointercancel', this.onUp);
  }

  private readonly onMove = (event: PointerEvent): void => {
    if (event.pointerId !== this.pointerId) {
      return;
    }
    const delta = (this.vertical ? event.clientY : event.clientX) - this.startPointer;
    if (!this.dragging) {
      if (Math.abs(delta) < 6) {
        return;
      }
      this.dragging = true;
      this.host.nativeElement.classList.add('dragging');
    }
    const node = this.host.nativeElement;
    if (this.vertical) {
      node.scrollTop = this.startScroll - delta;
    } else {
      node.scrollLeft = this.startScroll - delta;
    }
  };

  private readonly onUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.pointerId) {
      return;
    }
    this.unbind();
    this.host.nativeElement.classList.remove('dragging');
    if (this.dragging) {
      this.suppressClick = true;
    }
    this.dragging = false;
    this.pointerId = -1;
  };
}
