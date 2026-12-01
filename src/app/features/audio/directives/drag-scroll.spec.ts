import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DragScroll } from './drag-scroll';

@Component({
  imports: [DragScroll],
  template: `
    <div class="hit-row"><button type="button" class="hit-card" (click)="clicks = clicks + 1">A</button></div>
    <div class="side-lists"><button type="button" (click)="clicks = clicks + 1">Lista</button></div>
  `,
})
class Host {
  clicks = 0;
}

describe('DragScroll', () => {
  let fixture: ComponentFixture<Host>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [Host] }).compileComponents();
    fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
  });

  function row(): HTMLElement {
    return fixture.nativeElement.querySelector('.hit-row') as HTMLElement;
  }

  function lists(): HTMLElement {
    return fixture.nativeElement.querySelector('.side-lists') as HTMLElement;
  }

  it('scrolls with the mouse and does not activate the card', () => {
    const shelf = row();
    Object.defineProperty(shelf, 'scrollWidth', { value: 800 });
    Object.defineProperty(shelf, 'clientWidth', { value: 200 });
    shelf.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 100, bubbles: true }));
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, pointerType: 'mouse', clientX: 40, bubbles: true }));
    expect(shelf.scrollLeft).toBe(60);
    expect(shelf.classList.contains('dragging')).toBe(true);
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, pointerType: 'mouse', clientX: 40, bubbles: true }));
    shelf.querySelector('button')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(fixture.componentInstance.clicks).toBe(0);
    expect(shelf.classList.contains('dragging')).toBe(false);
  });

  it('leaves a click alone when the pointer barely moves', () => {
    const shelf = row();
    Object.defineProperty(shelf, 'scrollWidth', { value: 800 });
    Object.defineProperty(shelf, 'clientWidth', { value: 200 });
    shelf.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 100, bubbles: true }));
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, pointerType: 'mouse', clientX: 103, bubbles: true }));
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, pointerType: 'mouse', clientX: 103, bubbles: true }));
    shelf.querySelector('button')!.click();
    expect(fixture.componentInstance.clicks).toBe(1);
    expect(shelf.scrollLeft).toBe(0);
  });

  it('scrolls the playlist list with the mouse and the wheel', () => {
    const list = lists();
    Object.defineProperty(list, 'scrollHeight', { value: 900 });
    Object.defineProperty(list, 'clientHeight', { value: 200 });
    list.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 10, clientY: 80, bubbles: true }));
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, pointerType: 'mouse', clientX: 10, clientY: 20, bubbles: true }));
    expect(list.scrollTop).toBe(60);
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, pointerType: 'mouse', clientX: 10, clientY: 20, bubbles: true }));
    list.querySelector('button')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(fixture.componentInstance.clicks).toBe(0);

    const wheel = new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true });
    list.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    expect(list.scrollTop).toBe(100);
  });
});
