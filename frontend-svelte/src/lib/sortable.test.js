import { beforeEach, describe, expect, it, vi } from 'vitest';
import Sortable from 'sortablejs';
import { sortableButtons, sortableGroups, sortableTabs } from './sortable.js';
import { moveItem } from './reorder.js';

vi.mock('sortablejs', () => ({ default: { create: vi.fn() } }));

let instance;
beforeEach(() => {
  vi.clearAllMocks();
  instance = { option: vi.fn(), destroy: vi.fn() };
  Sortable.create.mockReturnValue(instance);
});

describe('Sortable actions', () => {
  it('updates tab authorization and uses the current reorder callback, then destroys the instance', () => {
    const node = {};
    const oldCallback = vi.fn();
    const currentCallback = vi.fn();
    const action = sortableTabs(node, { enabled: false, onReorder: oldCallback });
    const options = Sortable.create.mock.calls[0][1];
    expect(options.disabled).toBe(true);
    expect(options.handle).toBe('.tab-drag-handle');
    action.update({ enabled: true, onReorder: currentCallback });
    expect(instance.option).toHaveBeenCalledWith('disabled', false);
    const event = { oldDraggableIndex: 1, newDraggableIndex: 0 };
    options.onEnd(event);
    expect(currentCallback).toHaveBeenCalledWith(event);
    expect(oldCallback).not.toHaveBeenCalled();
    action.destroy();
    expect(instance.destroy).toHaveBeenCalledTimes(1);
  });

  it('preserves group isolation and cross-group button drops without owning configuration', () => {
    const buttonInstance = { option: vi.fn(), destroy: vi.fn() };
    Sortable.create.mockReturnValueOnce(instance).mockReturnValueOnce(buttonInstance);
    const onReorder = vi.fn();
    const groups = sortableGroups({}, onReorder);
    const groupOptions = Sortable.create.mock.calls[0][1];
    expect(groupOptions.group).toEqual({ name: 'kiss-groups', pull: false, put: false });
    const buttons = sortableButtons({}, onReorder);
    const buttonOptions = Sortable.create.mock.calls[1][1];
    expect(buttonOptions.group).toEqual({ name: 'kiss-buttons', pull: true, put: true });
    expect(buttonOptions.forceFallback).toBe(true);
    expect(buttonOptions.fallbackOnBody).toBe(true);
    const event = { from: { dataset: { groupId: 'source' } }, to: { dataset: { groupId: 'target' } } };
    buttonOptions.onEnd(event);
    expect(onReorder).toHaveBeenCalledWith(event);
    groups.destroy();
    buttons.destroy();
    expect(instance.destroy).toHaveBeenCalledTimes(1);
    expect(buttonInstance.destroy).toHaveBeenCalledTimes(1);
  });

  it('moves the original entry while ignoring incomplete and unchanged drops', () => {
    const first = { id: 'first' };
    const items = [first, { id: 'second' }, { id: 'third' }];
    expect(moveItem(items, undefined, 1)).toBe(false);
    expect(moveItem(items, 0, 0)).toBe(false);
    expect(moveItem(items, 0, 2)).toBe(true);
    expect(items.map((item) => item.id)).toEqual(['second', 'third', 'first']);
    expect(items[2]).toBe(first);
  });
});
